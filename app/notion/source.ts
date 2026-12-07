import type { DiscoveryActions } from './discovery-contract';
import type { ReadingIssue, ReadingResult, ReadingStatus } from './reading-contract';

export const maximumSources = 20;
export const connectionStorageWarning = '연결 설정을 파일에 보관하지 못했어요. 앱을 다시 열면 이 변경이 사라질 수 있어요.';

export type Source = {
  identifier: string;
  address: string;
  pageIdentifier: string;
  viewIdentifier?: string;
  state: 'pending' | 'readable' | 'unavailable' | 'error';
  title?: string;
  kind?: 'page' | 'database' | 'data-source' | 'view';
};

const identifierPattern = /^(?:[a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i;
const notionSourceKinds = new Map<string, NonNullable<Source['kind']>>([
  ['page', 'page'],
  ['database', 'database'],
  ['view', 'view'],
  ['database_view', 'view'],
  ['data_source', 'data-source'],
  ['dataSource', 'data-source'],
]);

export function normalizedIdentifier(value: string) {
  return identifierPattern.test(value) ? value.replaceAll('-', '').toLowerCase() : undefined;
}

// 공식 Notion 링크에서 페이지와 보기 ID만 뽑아 표준 주소로 바꾼다. 추적 인자와 해시는 버린다.
export function parseSource(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return;
  try {
    const address = new URL(value.trim());
    const target = address.pathname.split('/').filter(Boolean).at(-1) ?? '';
    const identifier = target.match(/(?:^|-)([a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i)?.[1];
    const trustedHost = ['notion.so', 'notion.site', 'notion.com'].some(
      (domain) => address.hostname === domain || address.hostname.endsWith('.' + domain),
    );
    if (!trustedHost || address.protocol !== 'https:' || address.port || address.username || address.password || !identifier) return;
    const pageIdentifier = normalizedIdentifier(identifier);
    if (!pageIdentifier) return;
    const views = address.searchParams.getAll('v');
    const viewIdentifier = normalizedIdentifier(views[0] ?? '');
    if (views.length > 1 || (views.length && !viewIdentifier)) return;
    const canonicalAddress = new URL('/' + pageIdentifier, 'https://www.notion.so');
    if (viewIdentifier) canonicalAddress.searchParams.set('v', viewIdentifier);
    return { address: canonicalAddress.href, pageIdentifier, viewIdentifier };
  } catch {
    return undefined;
  }
}

export function resultObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

// MCP 응답에서 구조화된 본문과 JSON으로 인코딩된 텍스트를 문서 후보로 모은다.
export function readToolPayloads(result: unknown) {
  const envelope = resultObject(result);
  if (!envelope || envelope.isError) return [];
  const candidates = [resultObject(envelope.structuredContent)];
  if (Array.isArray(envelope.content)) {
    for (const item of envelope.content) {
      const entry = resultObject(item);
      if (entry?.type !== 'text' || typeof entry.text !== 'string') continue;
      try { candidates.push(resultObject(JSON.parse(entry.text))); } catch { /* 일반 텍스트는 문서 후보에서 제외한다. */ }
    }
  }
  return candidates.filter((candidate) => candidate !== undefined);
}

// 응답이 요청한 소스를 가리키는지 확인할 때, 유효한 Notion 주소를 응답의 ID보다 우선한다.
export function readSourceMetadata({ result, source }: { result: unknown; source: Pick<Source, 'address' | 'pageIdentifier'> }) {
  for (const document of readToolPayloads(result)) {
    const returnedSource = parseSource(document.url);
    const returnedIdentifier = typeof document.id === 'string' ? normalizedIdentifier(document.id) : undefined;
    const matchesSource = returnedSource
      ? returnedSource.pageIdentifier === source.pageIdentifier
      : returnedIdentifier === source.pageIdentifier || document.id === source.address;
    if (!matchesSource) continue;

    const metadataType = resultObject(document.metadata)?.type;
    const kind = typeof metadataType === 'string' ? notionSourceKinds.get(metadataType) : undefined;
    if (!kind && typeof document.title !== 'string' && typeof document.text !== 'string') continue;
    return {
      title: typeof document.title === 'string' ? document.title.trim().slice(0, 160) : undefined,
      kind,
    } as const;
  }
}

export type SourceSummary = Omit<Source, 'pageIdentifier' | 'viewIdentifier'> & { isViewLink: boolean; readingExclusion?: ReadingIssue };
export type ReadingScope = { added: number; removed: number; removedSourceIdentifiers: string[]; analyzedSourceCount: number };
export type ConnectionSummary = {
  connection: 'disconnected' | 'connected' | 'expired';
  sources: SourceSummary[];
  busy: boolean;
  analysisConfigured?: boolean;
  reading?: ReadingStatus;
  latestReading?: ReadingResult;
  latestScope?: ReadingScope;
  discoveryActions?: Record<string, DiscoveryActions>;
  questionStorage?: { identity: string; expiresAt: number } | null;
};

export type NotionReturnPath = '/' | '/sources';

export type ConnectionAction =
  | { action: 'add'; address: string }
  | { action: 'remove' | 'retry'; identifier: string }
  | { action: 'reauthorize'; identifier: string; returnPath?: NotionReturnPath }
  | { action: 'connect'; returnPath?: NotionReturnPath }
  | { action: 'cancel-reading'; identifier: string }
  | { action: 'verify-pending' | 'start-reading' };

export type ConnectionResponse = ConnectionSummary & {
  message?: string;
  authorizationAddress?: string;
};

// 권한 거절과 일시 오류를 구분해 화면에서 각각 재승인과 다시 확인을 안내할 수 있게 한다.
export function sourceFailureState(error: unknown): 'unavailable' | 'error' {
  const response = resultObject(error);
  const content = Array.isArray(response?.content) ? response.content : [];
  const messages = [response?.code, response?.message, ...content.map((item) => resultObject(item)?.text)];
  return messages.some((message) => typeof message === 'string'
    && /object_not_found|page_not_found|restricted_resource|forbidden|permission denied|access denied|could not find (?:page|database)|not have access/i.test(message))
    ? 'unavailable' : 'error';
}
