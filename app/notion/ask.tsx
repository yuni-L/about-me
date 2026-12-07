'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import type { DiscoveryContext } from './discovery-contract';
import { formatDate } from './format';
import type { AnswerCitation, AnswerNote, AnswerView, AskEvent, AskReadiness, AskSelectedNote, AskStage } from './question-contract';
import { maximumQuestionLength, questionConnectionHeader } from './question-contract';
import styles from './settings.module.css';
import { clearObsoleteQuestionStorage, legacyQuestionStorageKey, questionDisconnectKey, questionNoteKey, questionStorageKey, removeQuestionStorage } from './question-storage';
import { Timeline } from './timeline';

const formatLabels: Record<AnswerView['format'], string> = {
  text: '이 답변은 글로 보여 드려요',
  comparison: '이 답변은 비교표로 보여 드려요',
  timeline: '이 답변은 타임라인으로 보여 드려요',
};
const formatNames: Record<AnswerView['format'], string> = { text: '글로', comparison: '비교표로', timeline: '타임라인으로' };

// 질문할 수 없는 상태별 안내와 이동할 곳. 연결·분석은 모두 독서노트 관리에서 한다.
const readinessGuides: Record<Exclude<AskReadiness, 'ready'>, { message: string; action: string }> = {
  'analysis-unconfigured': { message: '분석 설정이 필요해요.', action: '독서노트 관리로 가기' },
  disconnected: { message: '질문하려면 먼저 Notion 독서노트를 연결해 주세요.', action: '독서노트 연결하기' },
  expired: { message: 'Notion 연결이 만료됐어요. 다시 연결한 뒤 질문해 주세요.', action: 'Notion 다시 연결하기' },
  'no-result': { message: '질문은 분석한 독서노트 안에서 답해요. 먼저 독서노트를 분석해 주세요.', action: '독서노트 분석하러 가기' },
};

// 서버가 실제로 보낸 진행만 모은다. 단계 표시는 이 값으로만 그린다.
type AskTrace = { stage?: AskStage; selected?: AskSelectedNote[]; processed?: number; total?: number; format?: AnswerView['format'] };

type AskState =
  | { phase: 'idle' }
  | { phase: 'running'; trace: AskTrace }
  | { phase: 'answered'; entryId: string; trace: AskTrace }
  | { phase: 'cancelled'; trace: AskTrace }
  | { phase: 'failed'; message: string; trace: AskTrace }
  | { phase: 'interrupted' }
  | { phase: 'elsewhere' };

// 질문 기록. 이 브라우저의 localStorage에 최근 답변 10건(최신순)과 아직 답이 없는 마지막 질문 1건만 두고, 서버 저장·URL에는 넣지 않는다.
// 키는 서버가 준 연결 값(storageIdentity: 브라우저 세션·자격 revision의 해시)이고, 기록마다 답을 받은 분석·접근 범위 값(scope)을 둔다.
// 범위가 바뀌어도 기록은 지우지 않는다. 지우는 것은 연결 해제·다른 계정 재연결(연결 값이 바뀜)과 사용자의 삭제뿐이다.
// 노트 본문, 진행 과정(고른 노트·읽기 진행), 오류 문구는 저장하지 않는다. 답변에 이미 표시된 요약·인용·출처 링크만 남는다.
const maximumHistory = 10;
type HistoryEntry = { id: string; savedAt: string; scope: string; discoveryId?: string; question: string; answer: AnswerView };
// tabId·updatedAt: 진행 중인 질문을 보낸 탭과 그 탭이 마지막으로 살아 있다고 알린 시각. 다른 탭의 진행을 '멈춤'으로 오해하지 않게 한다.
type PendingAsk = { question: string; discoveryId?: string; phase: 'running' | 'cancelled' | 'failed'; tabId?: string; updatedAt?: number };
type QuestionRecord = { version: 3; savedAt: string; entries: HistoryEntry[]; pending?: PendingAsk };

// 저장된 값의 형태를 확인한다. 버전·저장 시각·범위와 답변의 각 항목까지 맞지 않으면 복원하지 않는다.
// 항목 하나라도 null이거나 모양이 다르면 렌더가 깨질 수 있으므로 복원하지 않는다(키는 지우지 않고 다음 저장 때 덮어쓴다).
const isText = (value: unknown): value is string => typeof value === 'string';
const isOptionalText = (value: unknown) => value === undefined || isText(value);
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const everyItem = (value: unknown, check: (item: unknown) => boolean) => Array.isArray(value) && value.every(check);
const isTextList = (value: unknown) => everyItem(value, isText);
const isAnswerNote = (item: unknown) => isRecord(item) && isText(item.id) && isText(item.address) && isOptionalText(item.title) && isOptionalText(item.date);
const isCitation = (item: unknown) => isRecord(item) && isText(item.note) && isOptionalText(item.quote);

function validAnswer(answer: unknown) {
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
function readRecord(identity: string): QuestionRecord | undefined {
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
function updateRecord({ identity, change }: { identity: string; change: (record: QuestionRecord) => QuestionRecord }) {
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
const heartbeatInterval = 5_000;
const heartbeatTimeout = 15_000;
const tabKey = 'about-me-ask-tab';

// 이 탭의 식별자. 새로고침해도 같은 탭이면 같은 값을 쓴다(sessionStorage는 탭마다 따로다).
function currentTabId() {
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
function runningElsewhere(pending?: PendingAsk) {
  return pending?.phase === 'running' && Boolean(pending.tabId) && pending.tabId !== currentTabId()
    && typeof pending.updatedAt === 'number' && Date.now() - pending.updatedAt < heartbeatTimeout;
}

function newEntryId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

// 이벤트 하나를 진행 기록에 반영한다. progress의 note는 같은 id의 칩을 실제 조회 값으로 갱신한다.
function applyEvent(trace: AskTrace, askEvent: AskEvent): AskTrace {
  if (askEvent.type === 'stage') return { ...trace, stage: askEvent.stage };
  if (askEvent.type === 'selected') return { ...trace, selected: askEvent.notes };
  if (askEvent.type === 'format') return { ...trace, format: askEvent.format };
  if (askEvent.type === 'progress') {
    const note = askEvent.note;
    const selected = note ? (trace.selected ?? []).map((item) => item.id === note.id ? { ...item, ...note } : item) : trace.selected;
    return { ...trace, processed: askEvent.processed, total: askEvent.total, selected };
  }
  return trace;
}

// 자유 질문 화면. 질문은 한 번의 POST 스트림으로 보내고, 주소·서버에는 남기지 않는다.
// 답변이 완성되면 질문을 답변 위 제목으로 옮기고 입력칸을 비운다. 취소·실패 뒤에는 입력칸에 질문을 남겨 다시 시도하게 한다.
// 완성된 답변은 질문 기록(최근 10건, 최신순)에 쌓이고, 최신 답변만 펼친다.
export function AskScreen({ readiness: initialReadiness, storageScope, storageIdentity, storageExpiresAt,
  initialDiscovery, unavailableDiscovery, availableNoteKeys }: {
  readiness: AskReadiness; storageScope?: string; storageIdentity?: string; storageExpiresAt?: number;
  initialDiscovery?: DiscoveryContext; unavailableDiscovery?: boolean; availableNoteKeys?: string[];
}) {
  const [discovery, setDiscovery] = useState(initialDiscovery);
  const [showDiscoveryNotice, setShowDiscoveryNotice] = useState(Boolean(unavailableDiscovery));
  // 없는 발견은 가리키던 주소만 교체한다. 자유 질문은 같은 화면에서 제출할 수 있다.
  useEffect(() => {
    if (unavailableDiscovery) window.history.replaceState(null, '', '/ask');
  }, [unavailableDiscovery]);
  const [question, setQuestion] = useState('');
  const [state, setState] = useState<AskState>({ phase: 'idle' });
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  // 지금 읽을 수 없는 노트(권한 거절·삭제된 주소)를 담은 기록. 확인이 끝나기 전 기록은 답변을 열지 않는다.
  const [readable, setReadable] = useState<Map<string, boolean>>(new Map());
  // 화면을 연 뒤 세션이 만료되거나 다른 탭에서 연결이 바뀌면 질문할 수 없는 상태로 바꾼다.
  const [invalidated, setInvalidated] = useState(false);
  const readiness: AskReadiness = invalidated ? 'expired' : initialReadiness;
  const controller = useRef<AbortController | null>(null);

  // 연결이 끝났을 때: 진행 중 질문을 끊고, 보이던 질문·답변을 비우고, 이 연결의 기록을 지운다.
  const invalidate = useRef(() => {});
  invalidate.current = () => {
    const active = controller.current;
    controller.current = null;
    active?.abort();
    setState({ phase: 'idle' });
    setQuestion('');
    setHistory([]);
    setInvalidated(true);
    if (storageIdentity) removeQuestionStorage(storageIdentity);
  };

  // 세션 만료 시각이 지나면 열린 화면에서도 기록과 답변을 비운다.
  useEffect(() => {
    if (!storageIdentity || !storageExpiresAt) return;
    const timer = setTimeout(() => invalidate.current(), Math.max(0, storageExpiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [storageIdentity, storageExpiresAt]);

  // 다른 탭이 이 연결이 끝났다고 알리면, 이 탭의 기록·답변도 비우고 진행 중 요청을 끊는다.
  // 다른 탭에서 기록을 더하거나 지우면 이 탭의 목록도 같은 기록으로 맞춘다. 기록 키가 사라진 것만으로는 연결 끊김으로 보지 않는다.
  useEffect(() => {
    if (!storageIdentity) return;
    const key = questionStorageKey(storageIdentity);
    const onStorage = (event: StorageEvent) => {
      if (event.key === questionDisconnectKey) {
        try {
          if (event.newValue && JSON.parse(event.newValue).identity === storageIdentity) invalidate.current();
        } catch { /* 알 수 없는 값은 무시한다. */ }
        return;
      }
      if (event.key !== key && event.key !== null) return;
      setHistory(readRecord(storageIdentity)?.entries ?? []);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [storageIdentity]);

  // 다른 범위에서 받은 기록이 지금 범위에 없는 노트를 담았는지 확인한다. 노트 ID는 연결 값과 함께 해시해 서버가 준 해시와 대조한다.
  useEffect(() => {
    if (!storageIdentity) return;
    const available = new Set(availableNoteKeys ?? []);
    let current = true;
    void Promise.all(history.map(async (entry) => {
      if (entry.scope === storageScope) return [entry.id, true] as const;
      const keys = await Promise.all(entry.answer.notes.map((note) => questionNoteKey({ identity: storageIdentity, noteId: note.id })));
      return [entry.id, keys.every((noteKey) => available.has(noteKey))] as const;
    })).then((checked) => { if (current) setReadable(new Map(checked)); }).catch(() => undefined);
    return () => { current = false; };
  }, [history, storageIdentity, storageScope, availableNoteKeys]);

  // 첫 렌더 뒤에 이 브라우저의 질문 기록을 복원한다. 연결 값이 없으면 이 기능의 기록을 모두, 있으면 다른 연결의 기록을 지운다.
  // 연결이 살아 있으면 질문할 수 없는 상태여도 기록 목록(삭제·모두 지우기)은 보여준다.
  // 답을 기다리던 질문은 질문할 수 있을 때만 입력칸에 되돌리고, 진행 중이던 질문은 다시 보내지 않고 멈췄다고 알린다.
  useEffect(() => {
    clearObsoleteQuestionStorage(storageIdentity);
    if (!storageIdentity) return;
    const record = readRecord(storageIdentity);
    if (!record) return;
    setHistory(record.entries);
    if (initialReadiness !== 'ready' || !storageScope) return;
    const stored = record.pending;
    if (!stored || stored.discoveryId !== initialDiscovery?.discoveryId) return;
    // 다른 탭이 지금 처리 중이면 멈췄다고 하지 않고, 그 탭이 끝나면 기록에 나타난다고 알린다. 이 탭에서 다시 보내지도 않는다.
    if (runningElsewhere(stored)) {
      setState({ phase: 'elsewhere' });
      return;
    }
    setQuestion(stored.question);
    if (stored.phase === 'failed') setState({ phase: 'failed', message: '질문을 처리하지 못했어요. 다시 시도해 주세요.', trace: {} });
    else if (stored.phase === 'cancelled') setState({ phase: 'cancelled', trace: {} });
    else setState({ phase: 'interrupted' });
  }, [initialReadiness, storageIdentity, storageScope, initialDiscovery?.discoveryId]);

  // 이 탭에서 질문을 처리하는 동안 살아 있다고 주기적으로 알린다(다른 탭이 멈춤으로 오해하지 않게).
  const running = state.phase === 'running';
  useEffect(() => {
    if (!running || !storageIdentity) return;
    const timer = setInterval(() => {
      const tabId = currentTabId();
      updateRecord({ identity: storageIdentity, change: (record) => record.pending?.phase === 'running' && record.pending.tabId === tabId
        ? { ...record, pending: { ...record.pending, updatedAt: Date.now() } } : record });
    }, heartbeatInterval);
    return () => clearInterval(timer);
  }, [running, storageIdentity]);

  // 다른 탭의 처리를 기다리는 동안: 그 탭이 끝나면 안내를 닫고, 알림이 끊기면(탭을 닫음) 멈췄다고 알리고 질문을 되돌린다.
  const waitingElsewhere = state.phase === 'elsewhere';
  useEffect(() => {
    if (!waitingElsewhere || !storageIdentity) return;
    const check = () => {
      const pending = readRecord(storageIdentity)?.pending;
      if (runningElsewhere(pending)) return;
      if (pending?.phase === 'running') {
        setQuestion(pending.question);
        setState({ phase: 'interrupted' });
      } else {
        setState({ phase: 'idle' });
      }
    };
    const timer = setInterval(check, heartbeatInterval);
    window.addEventListener('storage', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('storage', check);
    };
  }, [waitingElsewhere, storageIdentity]);

  // 화면을 떠나면(클라이언트 이동·브라우저 이탈·BFCache 보관) 진행 중인 질문을 끊는다. 늦게 온 응답은 이 화면에 반영하지 않는다.
  // BFCache로 보관됐다가 돌아오면 React 상태가 그대로 복원되므로, 끊은 질문은 '취소됨'으로 바꿔 진행 중으로 남지 않게 한다.
  useEffect(() => {
    const stop = () => {
      const active = controller.current;
      controller.current = null;
      active?.abort();
      return Boolean(active);
    };
    const leave = () => { if (stop()) setState((previous) => ({ phase: 'cancelled', trace: 'trace' in previous ? previous.trace : {} })); };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted && !controller.current) setState((previous) => previous.phase === 'running' ? { phase: 'cancelled', trace: previous.trace } : previous);
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', restore);
      stop();
    };
  }, []);

  async function send() {
    const text = question.trim();
    if (!text || controller.current || readiness !== 'ready') return;
    const current = new AbortController();
    controller.current = current;
    // 취소되거나 다음 질문으로 바뀐 시도의 결과는 화면에 반영하지 않는다.
    const active = () => controller.current === current && !current.signal.aborted;
    const remember = (phase: PendingAsk['phase']) => {
      if (storageIdentity && storageScope) updateRecord({ identity: storageIdentity, change: (record) => ({ ...record,
        pending: { question: text, phase, discoveryId: discovery?.discoveryId, tabId: currentTabId(), updatedAt: Date.now() } }) });
    };
    let trace: AskTrace = {};
    setState({ phase: 'running', trace });
    remember('running');
    const fail = (message: string) => {
      setState({ phase: 'failed', message, trace });
      remember('failed');
    };
    // 연결이 끝났다는 응답: 이전 계정의 질문·답변과 이 연결의 기록을 비우고 오류 안내만 남긴다. 실패 기록은 다시 쓰지 않는다.
    const disconnect = (message: string) => {
      invalidate.current();
      setState({ phase: 'failed', message, trace: {} });
    };
    // 발견 범위가 사라지면 질문은 그대로 두고 다음 제출부터 자유 질문 범위를 쓴다.
    const returnToFreeQuestion = () => {
      setDiscovery(undefined);
      setShowDiscoveryNotice(true);
      window.history.replaceState(null, '', '/ask');
      setState({ phase: 'failed', message: '작성한 질문은 자유 질문으로 다시 보낼 수 있어요.', trace: {} });
      if (storageIdentity && storageScope) updateRecord({ identity: storageIdentity, change: (record) => ({
        ...record, pending: { question: text, phase: 'failed' },
      }) });
    };
    try {
      const response = await fetch('/api/notion/ask', {
        method: 'POST',
        // 서버가 이 화면을 연 연결과 현재 쿠키의 연결이 같은지 대조한다. 오래 열린 탭이 새 연결로 질문하지 않게 한다.
        headers: { 'Content-Type': 'application/json', ...(storageIdentity ? { [questionConnectionHeader]: storageIdentity } : {}) }, body: JSON.stringify({ question: text, discoveryId: discovery?.discoveryId }),
        cache: 'no-store', referrerPolicy: 'same-origin', signal: current.signal,
      });
      if (!response.ok || !response.body) {
        const failure = await response.json().catch(() => undefined) as { message?: string; connectionInvalidated?: boolean; discoveryUnavailable?: boolean } | undefined;
        if (!active()) return;
        if (failure?.connectionInvalidated) {
          disconnect(failure.message || '연결이 끝났어요. 다시 연결해 주세요.');
          return;
        }
        if (failure?.discoveryUnavailable) {
          returnToFreeQuestion();
          return;
        }
        fail(failure?.message || '질문을 보내지 못했어요. 다시 시도해 주세요.');
        return;
      }
      const finished = await readEvents({ body: response.body, signal: current.signal, onEvent: (askEvent) => {
        if (!active()) return;
        if (askEvent.type === 'answer') {
          // 새 답변을 기록 맨 앞에 넣고 11번째부터는 지운다. 답을 기다리던 질문은 기록으로 옮겨졌으므로 비운다.
          // 서버가 확인한 분석 범위와 이어 물은 발견 ID를 별도로 보관한다.
          const entry: HistoryEntry = {
            id: newEntryId(), savedAt: new Date().toISOString(), scope: askEvent.scope ?? storageScope ?? '',
            discoveryId: discovery?.discoveryId, question: text, answer: askEvent.answer,
          };
          const add = (entries: HistoryEntry[]) => [entry, ...entries.filter((item) => item.id !== entry.id)].slice(0, maximumHistory);
          const saved = storageIdentity && storageScope
            ? updateRecord({ identity: storageIdentity, change: (record) => ({ ...record, entries: add(record.entries), pending: undefined }) })
            : undefined;
          setHistory((previous) => saved ? saved.entries : add(previous));
          setState({ phase: 'answered', entryId: entry.id, trace });
          setQuestion('');
        } else if (askEvent.type === 'error') {
          if (askEvent.connectionInvalidated) disconnect(askEvent.message);
          else if (askEvent.discoveryUnavailable) returnToFreeQuestion();
          else fail(askEvent.message);
        } else {
          trace = applyEvent(trace, askEvent);
          setState({ phase: 'running', trace });
        }
      } });
      // 답변이나 오류 없이 스트림이 끝나면 실패로 알린다.
      if (!finished && active()) fail('답변을 끝까지 받지 못했어요. 다시 시도해 주세요.');
    } catch {
      if (active()) fail('질문을 처리하지 못했어요. 다시 시도해 주세요.');
    } finally {
      if (controller.current === current) controller.current = null;
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send();
  }

  // Enter는 제출, Shift+Enter는 줄바꿈. 한글 등 입력 조합 중인 Enter는 글자를 확정하는 키이므로 제출하지 않는다.
  function submitOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    void send();
  }

  function cancel() {
    const active = controller.current;
    controller.current = null;
    active?.abort();
    setState((previous) => ({ phase: 'cancelled', trace: 'trace' in previous ? previous.trace : {} }));
    const text = question.trim();
    if (storageIdentity && storageScope) updateRecord({ identity: storageIdentity, change: (record) => ({ ...record, pending: { question: text, phase: 'cancelled', discoveryId: discovery?.discoveryId } }) });
  }

  // 기록 한 건 삭제. 저장소와 화면 목록을 함께 고친다.
  function removeEntry(id: string) {
    setHistory((previous) => previous.filter((entry) => entry.id !== id));
    if (storageIdentity) updateRecord({ identity: storageIdentity, change: (record) => ({ ...record, entries: record.entries.filter((entry) => entry.id !== id) }) });
  }

  // 기록 모두 지우기. 키를 지우면 다른 탭이 연결 끊김으로 받아들이므로, 빈 기록으로 덮어쓴다.
  function clearHistory() {
    setHistory([]);
    if (storageIdentity) updateRecord({ identity: storageIdentity, change: (record) => ({ ...record, entries: [] }) });
  }

  const guide = readiness === 'ready' ? undefined : readinessGuides[readiness];
  const retry = state.phase === 'cancelled' || state.phase === 'failed' || state.phase === 'interrupted';
  return <div className={styles.settingsHome}>
    <header className={styles.header}>
      <Link className={styles.wordmark} href="/">about-me</Link>
      <Link className={styles.backLink} href="/">← 발견으로</Link>
    </header>
    <main className={styles.discoveryHome} aria-labelledby="ask-heading">
      <h1 id="ask-heading" className={styles.discoveryTitle}>독서노트에 질문하기</h1>
      <p className={styles.askScope}>{discovery
        ? '‘' + discovery.title + '’에 이어 묻기 · 근거 노트 ' + discovery.noteCount + '건'
        : '마지막으로 분석한 독서노트 안에서 관련 노트를 찾아 답해요.'}</p>
      {showDiscoveryNotice && <p className={styles.summaryAlert} role="status">현재 범위에서 이 발견의 근거를 찾지 못해 자유 질문으로 이동했어요.</p>}
      {guide && <div className={styles.emptyHome}>
        <p>{guide.message}</p>
        <Link className={styles.barLink + ' ' + styles.primaryLink} href="/sources">{guide.action}</Link>
      </div>}
      <form className={styles.askForm} onSubmit={submit}>
        <label htmlFor="ask-question">질문</label>
        <textarea id="ask-question" rows={3} maxLength={maximumQuestionLength} value={question} disabled={running || Boolean(guide)}
          placeholder="예: 예전과 최근에 AI를 어떻게 다르게 봤어?" aria-describedby="ask-hint"
          onChange={(event) => setQuestion(event.target.value)} onKeyDown={submitOnEnter} />
        <p id="ask-hint" className={styles.askHint}>Enter로 보내고, Shift+Enter로 줄을 바꿔요.</p>
        <div className={styles.summaryActions}>
          {running
            // 두 버튼을 서로 다른 요소로 두고 취소 클릭의 기본 동작을 막는다. 같은 요소가 submit으로 바뀌면 그 클릭이 질문을 다시 보낸다.
            ? <button key="cancel" type="button" className={styles.barButton} onClick={(event) => { event.preventDefault(); cancel(); }}>취소</button>
            : <button key="submit" type="submit" className={styles.barButton + ' ' + styles.primary} disabled={!question.trim() || Boolean(guide)}>
                {retry ? '다시 묻기' : '질문하기'}
              </button>}
        </div>
      </form>
      {running && <AskProgress trace={state.trace} />}
      <p className={styles.screenReaderOnly} role="status">{running ? progressAnnouncement(state.trace) : ''}</p>
      {state.phase === 'interrupted' && <p className={styles.summaryAlert} role="alert">새로고침으로 진행이 멈췄어요. 질문은 그대로 남겨 두었어요.</p>}
      {state.phase === 'elsewhere' && <p className={styles.summaryAlert} role="status">다른 탭에서 질문을 처리하고 있어요. 끝나면 질문 기록에 나타나요.</p>}
      {state.phase === 'cancelled' && <p className={styles.summaryAlert} role="alert">질문을 취소했어요. 질문은 그대로 남겨 두었어요.</p>}
      {state.phase === 'failed' && <p className={styles.summaryAlert} role="alert">{state.message}</p>}
      {history.length > 0 && <section className={styles.askHistory} aria-labelledby="ask-history-heading">
        <h2 id="ask-history-heading" className={styles.screenReaderOnly}>질문 기록</h2>
        <ol className={styles.askHistoryList}>
          {history.map((entry, index) => {
            const trace = state.phase === 'answered' && state.entryId === entry.id ? state.trace : undefined;
            // 지금과 다른 분석·접근 범위에서 받은 답변은 한 줄로만 알린다.
            const earlier = entry.scope !== storageScope && <p className={styles.askEarlierScope}>이전 범위에서 받은 답변이에요</p>;
            const remove = <button type="button" className={styles.textButton} aria-label={'이 질문 기록 삭제: ' + entry.question}
              onClick={() => removeEntry(entry.id)}>삭제</button>;
            // 지금 읽을 수 없는 노트를 담은 기록은 인용·내용을 숨기고 질문 제목과 안내, 삭제만 남긴다. 확인 중에는 내용만 잠시 열지 않는다.
            const entryReadable = entry.scope === storageScope || readable.get(entry.id);
            if (entryReadable !== true) return <li key={entry.id}>
              <div className={styles.askHistoryRow}>
                <h2 id={'answer-' + entry.id} className={styles.askHistoryTitle}>{entry.question}</h2>
                {remove}
              </div>
              {entryReadable === false && <p className={styles.askEarlierScope}>지금 읽을 수 없는 노트가 포함돼 답변을 숨겼어요</p>}
            </li>;
            // 최신 답변만 펼치고, 이전 기록은 질문 제목만 보이게 접는다.
            return <li key={entry.id}>
              {index === 0
                ? <>
                    {trace && (trace.selected || trace.stage) && <details className={styles.askTrace}>
                      <summary>어떻게 찾았나요</summary>
                      <AskProgress trace={trace} finished />
                    </details>}
                    <AnswerPanel id={entry.id} question={entry.question} answer={entry.answer} note={earlier} />
                    <div className={styles.askHistoryActions}>{remove}</div>
                  </>
                // 삭제는 접힌 상태에서도 누를 수 있게 펼침 영역 밖, 제목 옆에 둔다.
                : <div className={styles.askHistoryRow}>
                    <details className={styles.askHistoryItem}>
                      <summary><h2 id={'answer-' + entry.id} className={styles.askHistoryTitle}>{entry.question}</h2></summary>
                      <AnswerPanel id={entry.id} answer={entry.answer} note={earlier} />
                    </details>
                    {remove}
                  </div>}
            </li>;
          })}
        </ol>
        <button type="button" className={styles.textButton} onClick={clearHistory}>기록 모두 지우기</button>
      </section>}
    </main>
  </div>;
}

type StepStatus = 'done' | 'current' | 'waiting';

// 서버가 보낸 실제 진행만으로 세로 단계 표시를 만든다. 서버가 건너뛴 단계(예: 고른 노트 0개)는 그리지 않는다.
function AskProgress({ trace, finished = false }: { trace: AskTrace; finished?: boolean }) {
  const order: AskStage[] = ['search', 'read', 'answer'];
  const reached = trace.stage ? order.indexOf(trace.stage) : -1;
  const status = (index: number, done: boolean): StepStatus => finished || done || reached > index ? 'done' : reached === index ? 'current' : 'waiting';
  const selected = trace.selected;
  const skippedRead = finished && selected?.length === 0;
  const steps: Array<{ key: string; label: string; status: StepStatus; detail?: ReactNode }> = [
    { key: 'search', label: '질문 이해·관련 노트 고르기', status: status(0, Boolean(selected)),
      detail: selected && <>
        <p>{selected.length ? '노트 ' + selected.length + '개를 골랐어요' : '관련 노트를 찾지 못했어요'}</p>
        {selected.length > 0 && <ul className={styles.askChips}>
          {selected.map((note) => <li key={note.id}>{note.date ? formatDate(note.date) : '날짜 미상'}{note.title && ' · ' + note.title}</li>)}
        </ul>}
      </> },
  ];
  if (!skippedRead && (trace.stage === 'read' || trace.stage === 'answer' || trace.total !== undefined || !finished)) {
    const total = trace.total ?? selected?.length;
    const processed = trace.processed ?? 0;
    steps.push({ key: 'read', label: '본문 읽기', status: status(1, false),
      detail: total !== undefined && (reached >= 1 || finished) && <div className={styles.askProgressBar}>
        <progress max={total || 1} value={processed} aria-label="본문 읽기 진행" />
        <span>{processed} / {total}</span>
      </div> });
  }
  // 답변 만들기는 서버가 그 단계에 들어갔을 때만 완료로 남긴다(본문을 하나도 못 읽으면 서버가 이 단계를 건너뛴다).
  if (trace.stage === 'answer' || !finished) steps.push({ key: 'answer', label: '답변 만들기', status: status(2, Boolean(trace.format) && trace.stage === 'answer') });
  if (trace.format) steps.push({ key: 'format', label: '답변 형식: ' + formatNames[trace.format] + ' 보여 드릴게요', status: 'done' });
  return <ol className={styles.askSteps} aria-label={finished ? '찾은 과정' : '진행 단계'}>
    {steps.map((step) => <li key={step.key} data-status={step.status} aria-current={step.status === 'current' ? 'step' : undefined}>
      <span className={styles.askStepMark} aria-hidden="true">{step.status === 'done' ? '✓' : ''}</span>
      <div className={styles.askStepBody}><span className={styles.askStepLabel}>{step.label}</span>{step.detail}</div>
    </li>)}
  </ol>;
}

function progressAnnouncement(trace: AskTrace) {
  if (trace.format) return '답변 형식을 정했어요';
  if (trace.stage === 'answer') return '답변 만드는 중';
  if (trace.stage === 'read') return '본문 읽는 중 ' + (trace.processed ?? 0) + ' / ' + (trace.total ?? trace.selected?.length ?? 0);
  if (trace.selected) return '노트 ' + trace.selected.length + '개를 골랐어요';
  return '관련 노트 고르는 중';
}

// NDJSON 스트림을 한 줄씩 읽어 이벤트로 넘긴다. 답변·오류(끝 이벤트) 뒤의 줄은 무시하고 읽기를 멈춘다.
async function readEvents({ body, signal, onEvent }: { body: ReadableStream<Uint8Array>; signal: AbortSignal; onEvent: (askEvent: AskEvent) => void }) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  const handle = (line: string) => {
    if (finished || !line.trim()) return;
    let parsed: AskEvent;
    try { parsed = JSON.parse(line); } catch { return; }
    if (parsed.type === 'answer' || parsed.type === 'error') finished = true;
    onEvent(parsed);
  };
  try {
    while (!finished && !signal.aborted) {
      const { value, done } = await reader.read();
      if (done) {
        handle(buffer + decoder.decode());
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      lines.forEach(handle);
    }
  } finally {
    if (finished || signal.aborted) await reader.cancel().catch(() => undefined);
  }
  return finished;
}

// 사용자가 쓴 질문을 제목으로 두고, 선택된 형식을 작게 알린 뒤 등록된 컴포넌트 3개 중 하나로만 그린다.
// 제목이 접힌 기록의 요약(summary)에 있으면 question 없이 그 제목을 이름으로 쓴다.
function AnswerPanel({ id, question, answer, note }: { id: string; question?: string; answer: AnswerView; note?: ReactNode }) {
  const notes = new Map(answer.notes.map((note) => [note.id, note]));
  return <section className={styles.answer} aria-labelledby={'answer-' + id}>
    {question !== undefined && <h2 id={'answer-' + id} className={styles.answerQuestion}>{question}</h2>}
    {note}
    <p className={styles.answerFormat}>{formatLabels[answer.format]}{answer.insufficient && <span className={styles.answerInsufficient}>근거 부족</span>}</p>
    {answer.format === 'text' && <TextAnswer answer={answer} notes={notes} />}
    {answer.format === 'comparison' && <ComparisonAnswer answer={answer} notes={notes} />}
    {answer.format === 'timeline' && <TimelineAnswer answer={answer} notes={notes} />}
  </section>;
}

type NotesById = Map<string, AnswerNote>;

function Paragraphs({ paragraphs }: { paragraphs: string[] }) {
  return <>{paragraphs.map((paragraph, index) => <p key={index} className={styles.findingSummary}>{paragraph}</p>)}</>;
}

// 노트 이름은 재조회에서 받은 제목, 없으면 날짜로 부른다.
function noteName(note?: AnswerNote) {
  return note?.title || (note?.date ? formatDate(note.date) + ' 노트' : '노트');
}

function SourceLink({ note, label }: { note?: AnswerNote; label: string }) {
  if (!note?.address.startsWith('https://')) return <span>{label}</span>;
  return <a href={note.address} target="_blank" rel="noopener noreferrer">{label}</a>;
}

// 검증된 인용 목록. 세 형식이 같은 방식으로 출처를 보여준다.
function Citations({ citations, notes }: { citations: AnswerCitation[]; notes: NotesById }) {
  if (!citations.length) return null;
  return <ol className={styles.findingEvidence} aria-label="출처">
    {citations.map((citation) => {
      const note = notes.get(citation.note);
      return <li key={citation.note}>
        <span className={styles.findingDate}>{note?.date ? formatDate(note.date) : '날짜 미상'}</span>
        {citation.quote && <q>{citation.quote}</q>}
        <SourceLink note={note} label={noteName(note) + ' 원문 열기'} />
      </li>;
    })}
  </ol>;
}

function TextAnswer({ answer, notes }: { answer: Extract<AnswerView, { format: 'text' }>; notes: NotesById }) {
  return <>
    <Paragraphs paragraphs={answer.paragraphs} />
    <Citations citations={answer.citations} notes={notes} />
  </>;
}

export function ComparisonAnswer({ answer, notes }: { answer: Extract<AnswerView, { format: 'comparison' }>; notes: NotesById }) {
  return <>
    <Paragraphs paragraphs={answer.summary} />
    <div className={styles.answerTableWrap}>
      <table className={styles.answerTable}>
        <thead><tr><th scope="col">비교 관점</th>{answer.columns.map((column) => <th key={column.note} scope="col">{column.label}</th>)}</tr></thead>
        <tbody>{answer.rows.map((row, index) => <tr key={index}><th scope="row">{row.aspect}</th>{row.cells.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
    <ul className={styles.findingEvidence} aria-label="비교한 노트">
      {answer.columns.map((column) => {
        const note = notes.get(column.note);
        return <li key={column.note}>
          <span className={styles.findingDate}>{note?.date ? formatDate(note.date) : '날짜 미상'}</span>
          <SourceLink note={note} label={column.label + ' 원문 열기'} />
        </li>;
      })}
    </ul>
    <Citations citations={answer.citations} notes={notes} />
  </>;
}

// 타임라인의 각 시점이 날짜·인용·원문 링크를 함께 보여준다. 출처 목록에는 타임라인에 없는 노트만 남겨 같은 근거를 두 번 그리지 않는다.
function TimelineAnswer({ answer, notes }: { answer: Extract<AnswerView, { format: 'timeline' }>; notes: NotesById }) {
  const pointNotes = new Set(answer.points.map((point) => point.note));
  const quotes = new Map(answer.citations.map((citation) => [citation.note, citation.quote]));
  return <>
    <Paragraphs paragraphs={answer.summary} />
    <Timeline label="시점별 생각" items={answer.points.map((point) => {
      const note = notes.get(point.note);
      const quote = quotes.get(point.note);
      return { key: point.note, date: point.date, content: <>
        <span>{point.perspective}</span>
        {quote && <q>{quote}</q>}
        <SourceLink note={note} label={noteName(note) + ' 원문 열기'} />
      </> };
    })} />
    <Citations citations={answer.citations.filter((citation) => !pointNotes.has(citation.note))} notes={notes} />
  </>;
}
