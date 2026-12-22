// 화면 테스트가 쓰는 가상 데이터. 실제 계정·토큰·노트 내용은 넣지 않는다.
import { createHash } from 'node:crypto';

const hex = (letter) => letter.repeat(32);
const pageAddress = (identifier) => 'https://www.notion.so/' + identifier;

// 가상 노트. 식별자는 주소의 페이지 ID와 같아야 서버가 질문 범위로 인정한다.
export const noteIds = { early: hex('a'), middle: hex('c'), late: hex('b'), outside: hex('d') };

// 서버 상태 폴더에 넣을 가상 브라우저 세션. 토큰 자리는 형식만 맞춘 가짜 문자열이다.
function virtualSession({ identifier, credentialRevision, sourceIdentifier, origin, basePath, withReading }) {
  const source = {
    identifier: sourceIdentifier, state: 'readable', kind: 'view', title: '가상 독서 기록',
    address: pageAddress(hex('e')) + '?v=' + hex('f'),
  };
  const connection = {
    identifier, credentialRevision, reconnect: false, sources: [source],
    callbackAddress: origin + basePath + '/api/notion/callback', expiresAt: Date.now() + 60 * 60 * 1000,
    tokens: { access_token: 'virtual-token-not-real', token_type: 'bearer' },
  };
  if (!withReading) return { connection };
  const note = (id, date, title) => ({ identifier: id, address: pageAddress(id), title, date, dateEvidence: 'property', sourceIdentifiers: [sourceIdentifier] });
  const latest = {
    finishedAt: '2026-01-02T03:04:05.000Z', partial: false, listed: 3,
    notes: [note(noteIds.early, '2021-05-01', '도구의 시대'), note(noteIds.middle, '2023-03-02', '세 번째 노트'), note(noteIds.late, '2025-11-20', '생각의 속도')],
    sources: [{ identifier: sourceIdentifier, listed: 3, listComplete: true, tabScopeUnverified: false, issues: [] }],
    findings: [{ title: '가상 관심사', kind: 'interest', summary: '가상 요약', evidence: [{ noteId: noteIds.early }, { noteId: noteIds.late }] }],
  };
  return { connection, reading: { sessionIdentifier: identifier, credentialRevision, latest } };
}

// 세션 세 개: 질문할 수 있는 연결 둘(서로 다른 계정 역할)과 분석 결과가 없는 연결 하나.
// basePath: 앱을 하위 경로(예: /about-me)에 띄울 때 그 접두어. 세션의 승인 콜백 주소도 그 아래여야 서버가 복원한다.
export function virtualState(origin, basePath = '') {
  const sessions = {
    first: virtualSession({ identifier: '11111111-1111-4111-8111-111111111111', credentialRevision: '11111111-2222-4111-8111-111111111111',
      sourceIdentifier: '11111111-3333-4111-8111-111111111111', origin, basePath, withReading: true }),
    second: virtualSession({ identifier: '22222222-1111-4222-8222-222222222222', credentialRevision: '22222222-2222-4222-8222-222222222222',
      sourceIdentifier: '22222222-3333-4222-8222-222222222222', origin, basePath, withReading: true }),
    noResult: virtualSession({ identifier: '33333333-1111-4333-8333-333333333333', credentialRevision: '33333333-2222-4333-8333-333333333333',
      sourceIdentifier: '33333333-3333-4333-8333-333333333333', origin, basePath, withReading: false }),
  };
  const all = Object.values(sessions);
  return {
    sessions: Object.fromEntries(Object.entries(sessions).map(([name, { connection }]) => [name, {
      cookie: connection.identifier, expiresAt: connection.expiresAt,
      // 서버의 questionStorage.identity와 같은 계산. 화면 저장 키를 테스트에서 미리 알기 위해 쓴다.
      identity: createHash('sha256').update(JSON.stringify([connection.identifier, connection.credentialRevision])).digest('hex'),
    }])),
    files: {
      'connections.json': { version: 1, sessions: all.map(({ connection }) => connection) },
      'last-reading.json': { version: 2, sessions: all.flatMap(({ reading }) => reading ?? []) },
    },
  };
}

// 질문 답변 가상 데이터.
const answerNotes = [
  { id: noteIds.early, title: '도구의 시대', date: '2021-05-01', address: pageAddress(noteIds.early) },
  { id: noteIds.late, title: '생각의 속도', date: '2025-11-20', address: pageAddress(noteIds.late) },
];
export const comparisonAnswer = {
  format: 'comparison', insufficient: false, notes: answerNotes, summary: ['비교 요약'], citations: [],
  columns: [{ label: '도구의 시대', note: noteIds.early }, { label: '생각의 속도', note: noteIds.late }],
  rows: [{ aspect: '태도', cells: ['경계', '활용'] }],
};
export const timelineAnswer = {
  format: 'timeline', insufficient: false, notes: answerNotes, summary: ['변화'], citations: [],
  points: [{ note: noteIds.early, date: '2021-05-01', perspective: '경계' }, { note: noteIds.late, date: '2025-11-20', perspective: '활용' }],
};
export const textAnswer = (word) => ({ format: 'text', insufficient: false, notes: [], citations: [], paragraphs: ['답변 ' + word] });

// 서버가 실제로 보내는 순서대로의 진행 이벤트.
export const fullPlan = (answer = comparisonAnswer) => [
  { delay: 80, event: { type: 'stage', stage: 'search' } },
  { delay: 250, event: { type: 'selected', notes: [{ id: noteIds.early, date: '2021-05-01' }, { id: noteIds.late, date: '2025-11-20', title: '생각의 속도' }] } },
  { delay: 80, event: { type: 'stage', stage: 'read' } },
  { delay: 80, event: { type: 'progress', processed: 0, total: 2 } },
  { delay: 250, event: { type: 'progress', processed: 1, total: 2, note: { id: noteIds.early, date: '2021-05-01', title: '도구의 시대' } } },
  { delay: 250, event: { type: 'progress', processed: 2, total: 2, note: { id: noteIds.late, date: '2025-11-20', title: '생각의 속도' } } },
  { delay: 80, event: { type: 'stage', stage: 'answer' } },
  { delay: 250, event: { type: 'format', format: answer.format } },
  { delay: 80, event: { type: 'answer', answer } },
];

// 홈·독서노트 관리 화면이 받는 연결 요약(/api/notion 응답) 가상 데이터.
export function homeSummary() {
  const tab = { identifier: 'tab', address: pageAddress(hex('a')) + '?v=' + hex('b'), state: 'readable', isViewLink: true, title: '독서 기록', kind: 'database' };
  const page = { identifier: 'page', address: pageAddress(hex('c')), state: 'readable', isViewLink: false, kind: 'page' };
  const notes = ['2021-05-01', '2023-03-02', '2025-11-20'].map((date, index) => ({
    identifier: 'n' + index, address: pageAddress(String(index).repeat(32)), date, dateEvidence: 'property', sourceIdentifiers: ['tab'],
  }));
  const latestReading = {
    finishedAt: '2026-01-02T03:04:05.000Z', partial: false, listed: 3, notes,
    sources: [{ identifier: 'tab', listed: 3, listComplete: true, tabScopeUnverified: false, issues: [] }],
    findings: [
      { title: '관심사', kind: 'interest', summary: '가상 요약', evidence: [{ noteId: 'n0' }, { noteId: 'n1' }] },
      { title: '변화', kind: 'shift', summary: '가상 요약', evidence: [{ noteId: 'n0', date: '2021-05-01', quote: '가상 인용' }, { noteId: 'n1', date: '2023-03-02' }, { noteId: 'n2', date: '2025-11-20' }] },
    ],
  };
  return { connection: 'connected', busy: false, analysisConfigured: true, sources: [tab, page], latestReading };
}
