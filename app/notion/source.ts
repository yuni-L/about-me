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
  // 표 전체 주소일 때 접근 확인에서 찾은 첫 번째 보기(탭). 이 보기로 목록을 읽는다.
  defaultView?: SourceView;
  // 표 전체 주소의 보기를 확인했는지. 확인했는데 보기가 없으면 다시 조회하지 않고 '탭 주소 필요'로 둔다.
  defaultViewChecked?: boolean;
};
// databaseIdentifier: 페이지 안에 들어 있는 표를 읽을 때 그 표 자체의 ID. 없으면 소스 주소의 표를 읽는다.
export type SourceView = { identifier: string; name?: string; databaseIdentifier?: string };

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
      // 표 응답에서는 첫 번째 보기를, 페이지 응답에서는 페이지 안에 들어 있는 첫 번째 표를 찾는다.
      defaultView: kind === 'page' ? undefined : firstView(document),
      embeddedTable: kind === 'page' ? embeddedTable(document) : undefined,
    } as const;
  }
}

const viewIdentifierPattern = /(?:view:\/\/|[?&]v=)([a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})/i;

// 보기 하나의 식별자와 이름. 'view://ID'나 '?v=ID' 주소, 또는 id 값에서 식별자를 읽는다.
function viewFromObject(value: unknown): SourceView | undefined {
  const view = resultObject(value);
  if (!view) return;
  const address = typeof view.url === 'string' ? view.url.match(viewIdentifierPattern)?.[1] : undefined;
  const identifier = normalizedIdentifier(address ?? (typeof view.id === 'string' ? view.id : ''));
  if (!identifier) return;
  return { identifier, name: typeof view.name === 'string' && view.name.trim() ? view.name.trim().slice(0, 160) : undefined };
}

// 표(데이터베이스) 조회 응답에서 첫 번째 보기를 찾는다. 구조화된 views 목록을 먼저 보고,
// 없으면 본문 텍스트의 <view url="..."> 블록 순서대로 찾는다. 이름은 속성이나 블록 안 JSON의 name에서 읽는다.
function firstView(document: Record<string, unknown>): SourceView | undefined {
  const listed = Array.isArray(document.views) ? document.views : [];
  for (const value of listed) {
    const view = viewFromObject(value);
    if (view) return view;
  }
  if (typeof document.text !== 'string') return;
  const blockView = viewFromBlocks(document.text);
  if (blockView) return blockView;
  // 블록 모양이 다르더라도, 표 응답에 나오는 view:// 주소(공식 문서에 적힌 형식)를 순서대로 찾는다.
  const identifier = normalizedIdentifier(document.text.match(/view:\/\/([a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})/i)?.[1] ?? '');
  return identifier ? { identifier } : undefined;
}

function viewFromBlocks(text: string): SourceView | undefined {
  // 닫는 태그가 없는 블록은 다음 <view> 앞이나 본문 끝까지를 한 블록으로 본다.
  for (const block of text.matchAll(/<view\b([^>]*)>([\s\S]*?)(?:<\/view>|(?=<view\b)|$)/gi)) {
    const [, attributes, inner] = block;
    const identifier = normalizedIdentifier(attributes.match(viewIdentifierPattern)?.[1] ?? '');
    if (!identifier) continue;
    const name = attributes.match(/\bname="([^"]+)"/)?.[1] ?? jsonString(inner.match(/"name"\s*:\s*"((?:[^"\\]|\\.)*)"/)?.[1]);
    return { identifier, name: name?.trim() ? name.trim().slice(0, 160) : undefined };
  }
}

// 페이지 응답 본문에서 그 안에 들어 있는 첫 번째 표를 다시 조회할 주소로 찾는다.
// 공식 문서에 적힌 데이터 소스 주소(collection://ID)와, <database> 블록의 Notion 주소 중 본문에서 먼저 나오는 것을 쓴다.
function embeddedTable(document: Record<string, unknown>) {
  if (typeof document.text !== 'string') return;
  const dataSource = document.text.match(/collection:\/\/([a-f\d]{32}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})/i);
  const databaseBlock = document.text.match(/<database\b[^>]*\burl="\{*([^"}]+)\}*"/i);
  const database = databaseBlock ? parseSource(databaseBlock[1]) : undefined;
  const candidates = [
    dataSource && { index: dataSource.index ?? 0, address: 'collection://' + dataSource[1] },
    database && databaseBlock && { index: databaseBlock.index ?? 0, address: database.address },
  ].filter((candidate): candidate is { index: number; address: string } => Boolean(candidate));
  return candidates.sort((left, right) => left.index - right.index)[0]?.address;
}

// 페이지 안 표를 다시 조회한 응답에서 첫 번째 보기와 그 표 자체의 ID를 찾는다. 표 ID를 모르면 보기 주소를 만들 수 없어 쓰지 않는다.
export function readEmbeddedTableView(result: unknown): SourceView | undefined {
  for (const document of readToolPayloads(result)) {
    const view = firstView(document);
    const databaseIdentifier = parseSource(document.url)?.pageIdentifier;
    if (view && databaseIdentifier) return { ...view, databaseIdentifier };
  }
}

// 블록 안 JSON 문자열 값의 이스케이프(\" \\ \uXXXX 등)를 푼다. 풀 수 없으면 이름을 쓰지 않는다.
function jsonString(raw?: string) {
  if (raw === undefined) return;
  try { return JSON.parse('"' + raw + '"') as string; } catch { return undefined; }
}

// 표 전체 주소를 첫 번째 보기 주소로 바꾼다. 목록 읽기는 기존 보기(view) 방식을 그대로 쓴다.
export function sourceViewAddress(source: Pick<Source, 'address' | 'pageIdentifier' | 'viewIdentifier' | 'defaultView'>) {
  if (source.viewIdentifier || !source.defaultView) return source.address;
  const address = new URL('/' + (source.defaultView.databaseIdentifier ?? source.pageIdentifier), 'https://www.notion.so');
  address.searchParams.set('v', source.defaultView.identifier);
  return address.href;
}

export type SourceSummary = Omit<Source, 'pageIdentifier' | 'viewIdentifier' | 'defaultView'> & {
  isViewLink: boolean; readsDefaultView?: boolean; readingExclusion?: ReadingIssue;
};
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
