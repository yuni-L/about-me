// 질문 화면의 질문 기록 저장: 이 브라우저의 기록 형식 검사·이전 형식 이관·읽기·쓰기와 진행 중 탭 표시.
import type { AnswerView } from './question-contract';
import { maximumQuestionLength } from './question-contract';
import { legacyQuestionStorageKey, questionStorageKey } from './question-storage';

// 질문 기록. 이 브라우저의 localStorage에 최근 답변 10건(최신순)과 아직 답이 없는 마지막 질문 1건만 두고, 서버 저장·URL에는 넣지 않는다.
// 키는 서버가 준 연결 값(storageIdentity: 브라우저 세션·자격 revision의 해시)이고, 기록마다 답을 받은 분석·접근 범위 값(scope)을 둔다.
// 범위가 바뀌어도 기록은 지우지 않는다. 지우는 것은 연결 해제·다른 계정 재연결(연결 값이 바뀜)과 사용자의 삭제뿐이다.
// 노트 본문, 진행 과정(고른 노트·읽기 진행), 오류 문구는 저장하지 않는다. 답변에 이미 표시된 요약·인용·출처 링크만 남는다.
export const maximumHistory = 10;
export type HistoryEntry = { id: string; savedAt: string; scope: string; discoveryId?: string; question: string; answer: AnswerView };
// tabId·updatedAt: 진행 중인 질문을 보낸 탭과 그 탭이 마지막으로 살아 있다고 알린 시각. 다른 탭의 진행을 '멈춤'으로 오해하지 않게 한다.
export type PendingAsk = { question: string; discoveryId?: string; phase: 'running' | 'cancelled' | 'failed'; tabId?: string; updatedAt?: number };
export type QuestionRecord = { version: 3; savedAt: string; entries: HistoryEntry[]; pending?: PendingAsk };

// 저장된 값의 형태를 확인한다. 버전·저장 시각·범위와 답변의 각 항목까지 맞지 않으면 복원하지 않는다.
// 항목 하나라도 null이거나 모양이 다르면 렌더가 깨질 수 있으므로 복원하지 않는다(키는 지우지 않고 다음 저장 때 덮어쓴다).
const isText = (value: unknown): value is string => typeof value === 'string';
const isOptionalText = (value: unknown) => value === undefined || isText(value);
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const everyItem = (value: unknown, check: (item: unknown) => boolean) => Array.isArray(value) && value.every(check);
const isTextList = (value: unknown) => everyItem(value, isText);
const isAnswerNote = (item: unknown) => isRecord(item) && isText(item.id) && isText(item.address) && isOptionalText(item.title) && isOptionalText(item.date);
const isCitation = (item: unknown) => isRecord(item) && isText(item.note) && isOptionalText(item.quote);

export function validAnswer(answer: unknown) {
  if (!isRecord(answer) || typeof answer.insufficient !== 'boolean' || !everyItem(answer.notes, isAnswerNote) || !everyItem(answer.citations, isCitation)) return false;
  if (answer.format === 'text') return isTextList(answer.paragraphs);
  if (!isTextList(answer.summary)) return false;
  if (answer.format === 'comparison') {
    return everyItem(answer.columns, (column) => isRecord(column) && isText(column.label) && isText(column.note))
      && everyItem(answer.rows, (row) => isRecord(row) && isText(row.aspect) && isTextList(row.cells));
  }
  if (answer.format === 'timeline') {
    return everyItem(answer.points, (point) => isRecord(point) && isText(point.note) && isText(point.date) && isText(point.perspective));
  }
  return false;
}

const isDate = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value));
const isQuestion = (value: unknown): value is string => isText(value) && value.length <= maximumQuestionLength;
const pendingPhases = new Set(['running', 'cancelled', 'failed']);

function validRecord(value: unknown): value is QuestionRecord {
  if (!isRecord(value) || value.version !== 3 || !isDate(value.savedAt)) return false;
  const pending = value.pending;
  return everyItem(value.entries, (entry) => isRecord(entry) && isText(entry.id) && isDate(entry.savedAt) && isText(entry.scope) && isOptionalText(entry.discoveryId) && isQuestion(entry.question) && validAnswer(entry.answer))
    && (pending === undefined || (isRecord(pending) && isQuestion(pending.question) && isOptionalText(pending.discoveryId) && pendingPhases.has(pending.phase as string)
      && isOptionalText(pending.tabId) && (pending.updatedAt === undefined || typeof pending.updatedAt === 'number')));
}

// 이전 형식(마지막 질문 1건)을 기록 형식으로 옮긴다. 답변이 있으면 첫 기록, 없으면 답을 기다리던 질문으로 둔다.
function migrateSingle(value: unknown): QuestionRecord | undefined {
  if (!isRecord(value) || value.version !== 2 || !isDate(value.savedAt) || !isText(value.scope) || !isQuestion(value.question)) return;
  const base = { version: 3 as const, savedAt: value.savedAt };
  if (value.phase === 'answered' && validAnswer(value.answer)) {
    return { ...base, entries: [{ id: 'migrated-' + value.savedAt, savedAt: value.savedAt, scope: value.scope, question: value.question, answer: value.answer as AnswerView }] };
  }
  if (pendingPhases.has(value.phase as string)) return { ...base, entries: [], pending: { question: value.question, phase: value.phase as PendingAsk['phase'] } };
}

// 저장된 기록을 읽는다. 형식이 맞지 않거나 읽을 수 없으면 복원하지 않고, 키는 지우지 않은 채 다음 저장에서 덮어쓴다.
// v3 기록이 없으면 이전 1건 형식(v2)을 옮겨 v3로 저장하고 v2 키를 정리한다.
export function readRecord(identity: string): QuestionRecord | undefined {
  try {
    const raw = localStorage.getItem(questionStorageKey(identity));
    if (raw) {
      const stored: unknown = JSON.parse(raw);
      return validRecord(stored) ? { ...stored, entries: stored.entries.slice(0, maximumHistory) } : undefined;
    }
    const legacy = localStorage.getItem(legacyQuestionStorageKey(identity));
    if (!legacy) return;
    const migrated = migrateSingle(JSON.parse(legacy));
    if (migrated) localStorage.setItem(questionStorageKey(identity), JSON.stringify(migrated));
    localStorage.removeItem(legacyQuestionStorageKey(identity));
    return migrated;
  } catch {
    return undefined;
  }
}

// 저장소의 최신 기록을 읽어 고친 뒤 다시 쓴다. 다른 탭이 더한 기록도 잃지 않도록 매번 저장소에서 다시 읽는다.
// 저장에 실패하면 undefined를 돌려 화면이 메모리 목록에 그대로 쌓게 한다.
export function updateRecord({ identity, change }: { identity: string; change: (record: QuestionRecord) => QuestionRecord }) {
  const current: QuestionRecord = readRecord(identity) ?? { version: 3, savedAt: new Date().toISOString(), entries: [] };
  const next = { ...change(current), savedAt: new Date().toISOString() };
  try {
    localStorage.setItem(questionStorageKey(identity), JSON.stringify(next));
    return next;
  } catch {
    return undefined;
  }
}

// 진행 중 표시를 갱신하는 간격과, 갱신이 이보다 오래 끊기면 그 탭이 닫혔다고 보는 시간.
export const heartbeatInterval = 5_000;
export const heartbeatTimeout = 15_000;
const tabKey = 'about-me-ask-tab';

// 이 탭의 식별자. 새로고침해도 같은 탭이면 같은 값을 쓴다(sessionStorage는 탭마다 따로다).
export function currentTabId() {
  try {
    const stored = sessionStorage.getItem(tabKey);
    if (stored) return stored;
    const created = newEntryId();
    sessionStorage.setItem(tabKey, created);
    return created;
  } catch {
    return 'tab';
  }
}

// 다른 탭이 지금 이 질문을 처리하고 있는지: 진행 중이고, 다른 탭이 보냈고, 최근에 살아 있다고 알렸다.
export function runningElsewhere(pending?: PendingAsk) {
  return pending?.phase === 'running' && Boolean(pending.tabId) && pending.tabId !== currentTabId()
    && typeof pending.updatedAt === 'number' && Date.now() - pending.updatedAt < heartbeatTimeout;
}

export function newEntryId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
}
