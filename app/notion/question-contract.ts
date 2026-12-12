import type { AnalysisUsage, ReadNote } from './reading-contract';
import type { ConnectionSummary } from './source';

// 자유 질문의 화면·서버·생성기 계약. 질문과 답변은 저장하지 않고 한 번의 POST 스트림으로 주고받는다.
// POST /api/notion/ask { question } → application/x-ndjson 한 줄에 AskEvent 하나. 사전 거절은 4xx JSON { message }.
// 취소·페이지 이탈은 요청의 AbortController로 끊는다.

export type AskStage = 'search' | 'read' | 'answer';

// 진행 이벤트는 서버의 실제 진행만 담는다(가짜 단계·지연 없음).
// selected: 관련 노트를 고른 직후(제목은 후보 메타에 있을 때만), progress: 0/N으로 시작해 본문 한 건 조회가 끝날 때마다(note는 실제 조회에서 확인한 날짜·제목, 같은 id로 칩 갱신),
// 고른 노트가 0개면 read·answer 단계와 progress가 없고, 읽은 본문이 0건이면 answer 단계 없이 근거 부족 답변으로 끝난다.
// format: 답변을 만들고 검증해 확정된 형식(answer 직전).
export type AskSelectedNote = { id: string; date?: string; title?: string };
export type AskEvent =
  | { type: 'stage'; stage: AskStage }
  | { type: 'selected'; notes: AskSelectedNote[] }
  | { type: 'progress'; processed: number; total: number; note?: AskSelectedNote }
  | { type: 'format'; format: AnswerView['format'] }
  // scope: 서버가 이 답변에 실제로 쓴 분석·접근 범위 값. 화면은 이 값으로 기록의 범위를 저장한다.
  | { type: 'answer'; answer: AnswerView; usage?: AnalysisUsage; scope?: string }
  // remaining: 예시 질문에서 실패한 질문의 횟수를 돌려준 뒤 남은 횟수.
  | { type: 'error'; message: string; usage?: AnalysisUsage; connectionInvalidated?: boolean; discoveryUnavailable?: boolean; remaining?: number };

// 예시 질문 응답의 남은 횟수 헤더. 서버(예시 질문 API)와 화면이 함께 쓴다.
export const demoRemainingHeader = 'x-about-me-demo-remaining';

// 답변이 참조하는 노트. 서버가 실제로 읽은 노트만 담고, 원문 링크는 읽은 노트의 주소만 쓴다.
export type AnswerNote = { id: string; title?: string; date?: string; address: string };

export type AnswerCitation = { note: string; quote?: string };

// 검증을 통과한 답변. 노트는 모두 id로 notes를 참조한다.
// comparison·timeline 검증에 실패하거나 제시한 근거가 모두 가짜면 text로 낮추고 insufficient를 true로 둔다(모델 문단 대신 안내 문구).
export type AnswerView =
  | { format: 'text'; insufficient: boolean; notes: AnswerNote[]; paragraphs: string[]; citations: AnswerCitation[] }
  | { format: 'comparison'; insufficient: false; notes: AnswerNote[]; summary: string[]; citations: AnswerCitation[]; columns: Array<{ label: string; note: string }>; rows: Array<{ aspect: string; cells: string[] }> }
  | { format: 'timeline'; insufficient: false; notes: AnswerNote[]; summary: string[]; citations: AnswerCitation[]; points: Array<{ note: string; date: string; perspective: string }> };

// 생성기 입력. 후보는 마지막 성공 결과의 노트(현재 소스에 속하고 접근이 확인된 것)이고, 답변 입력은 서버가 범위 안에서 다시 읽은 본문이다.
// 후보의 title은 저장된 노트 제목이 있을 때만, hints는 그 노트를 근거로 쓴 발견 제목이다. 둘 다 없으면 날짜와 별칭만으로 고른다.
export type QuestionCandidate = Pick<ReadNote, 'identifier' | 'date'> & { title?: string; hints?: string[] };
export type QuestionNote = Pick<ReadNote, 'identifier' | 'address' | 'date'> & { title?: string; body: string };

export interface QuestionGenerator {
  // 관련 노트를 후보 안에서 최대 20개 고른다. 반환 ID는 항상 후보의 부분 집합이다.
  selectNotes(input: { question: string; candidates: QuestionCandidate[]; signal: AbortSignal }): Promise<{ identifiers: string[]; usage?: AnalysisUsage }>;
  // 다시 읽은 본문으로 답변을 만들고 검증한 결과를 돌려준다.
  answer(input: { question: string; notes: QuestionNote[]; signal: AbortSignal }): Promise<{ answer: AnswerView; usage?: AnalysisUsage }>;
}

export const maximumQuestionNotes = 20;
export const maximumQuestionLength = 500;
export const questionConnectionHeader = 'x-about-me-question-connection';

// 질문할 수 있는 상태인지. 화면은 SSR 요약으로 판단하고, 서버는 같은 규칙으로 사전 거절한다.
export type AskReadiness = 'ready' | 'analysis-unconfigured' | 'disconnected' | 'expired' | 'no-result';

export function askReadiness(summary?: ConnectionSummary): AskReadiness {
  if (!summary || summary.connection === 'disconnected') return 'disconnected';
  if (summary.connection === 'expired') return 'expired';
  if (summary.analysisConfigured === false) return 'analysis-unconfigured';
  const readable = new Set(summary.sources.filter(({ state }) => state === 'readable').map(({ identifier }) => identifier));
  if (!summary.latestReading?.notes.some(({ sourceIdentifiers }) => sourceIdentifiers.some((identifier) => readable.has(identifier)))) {
    return 'no-result';
  }
  return 'ready';
}

// 선택·답변 두 번의 모델 호출 사용량을 합친다. 둘 중 하나라도 없으면 아는 값만 더한다.
export function addUsage(...parts: Array<AnalysisUsage | undefined>): AnalysisUsage | undefined {
  const known = parts.filter((part): part is AnalysisUsage => Boolean(part));
  if (!known.length) return;
  return known.reduce((total, part) => ({ inputTokens: total.inputTokens + part.inputTokens, outputTokens: total.outputTokens + part.outputTokens }),
    { inputTokens: 0, outputTokens: 0 });
}
