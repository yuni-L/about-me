import type { Source } from './source';

export type ReadingIssue = 'page-list-unverified' | 'tab-required' | 'access-unconfirmed'
  | 'list-incomplete' | 'body-incomplete' | 'rate-limited';

export type BodyFailure = 'truncated' | 'rate-limited' | 'timeout' | 'response-format' | 'empty' | 'access-denied' | 'request-error';
export type BodyFormatFailure = 'no-payload' | 'identity-unconfirmed' | 'body-field-unrecognized';
export type BodyReadingReport = {
  failures: Partial<Record<BodyFailure, number>>;
  formatFailures?: Partial<Record<BodyFormatFailure, number>>;
  recoveredSubtrees: number;
};

export type ReadingSource = {
  identifier: string;
  listed: number;
  listComplete: boolean;
  tabScopeUnverified: boolean;
  issues: ReadingIssue[];
};

export type ReadNote = {
  identifier: string;
  address: string;
  title?: string;
  date: string | null;
  dateEvidence: 'property' | 'body' | null;
  sourceIdentifiers: string[];
};

export type ReadingResult = {
  finishedAt: string;
  partial: boolean;
  listed: number;
  notes: ReadNote[];
  sources: ReadingSource[];
  finding?: Discovery;
  findings?: Discovery[];
  bodyReport?: BodyReadingReport;
  usage?: AnalysisUsage;
};

export type AnalysisUsage = { inputTokens: number; outputTokens: number };
export type DiscoveryEvidence = { noteId: string; quote?: string; date?: string };
export type Discovery = { discoveryId?: string; title: string; kind: 'interest' | 'shift'; summary: string; evidence: DiscoveryEvidence[] };
// 이전 파일의 단일 발견과 현재 파일의 발견 목록을 같은 방식으로 읽는다.
export function readingFindings(result: ReadingResult): Discovery[] {
  return result.findings ?? (result.finding ? [result.finding] : []);
}

export type ReadingStatus = {
  identifier: string;
  phase: 'list' | 'body' | 'analyzing' | 'cancelling' | 'completed' | 'cancelled' | 'failed';
  listed: number;
  processed: number;
  total: number;
  read?: number;
  bodyReport?: BodyReadingReport;
  usage?: AnalysisUsage;
  message?: string;
};

// 이후 결과 생성기는 검증된 출처와 메모리에만 있는 본문을 입력으로 받는다.
export interface DiscoveryGenerator {
  generate(input: { notes: Array<ReadNote & { body: string }>; signal: AbortSignal }): Promise<{ discoveries: Discovery[]; model: string; usage?: AnalysisUsage }>;
}

// 탭 주소이거나, 표 전체 주소에서 첫 번째 보기를 찾았으면 분석에 넣는다.
export function readingExclusion(source: Pick<Source, 'kind' | 'state'> & { isViewLink: boolean; readsDefaultView?: boolean }): ReadingIssue | undefined {
  if (source.state !== 'readable') return 'access-unconfirmed';
  if (source.isViewLink || source.readsDefaultView) return;
  return source.kind === 'page' ? 'page-list-unverified' : 'tab-required';
}

export function readingActive(status?: ReadingStatus) {
  return status?.phase === 'list' || status?.phase === 'body' || status?.phase === 'analyzing' || status?.phase === 'cancelling';
}
