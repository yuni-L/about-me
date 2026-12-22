'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { AnswerPanel } from './ask-answer';
import { currentTabId, heartbeatInterval, maximumHistory, newEntryId, readRecord, runningElsewhere, updateRecord } from './ask-history-storage';
import type { HistoryEntry, PendingAsk } from './ask-history-storage';
import { AskProgress, applyEvent, progressAnnouncement } from './ask-progress';
import type { AskTrace } from './ask-progress';
import type { DiscoveryContext } from './discovery-contract';
import type { AskEvent, AskReadiness } from './question-contract';
import { demoRemainingHeader, maximumQuestionLength, questionConnectionHeader } from './question-contract';
import styles from './settings.module.css';
import { clearObsoleteQuestionStorage, questionDisconnectKey, questionNoteKey, questionStorageKey, removeQuestionStorage } from './question-storage';
import { appPath } from './base-path';
import { revealStart } from './reveal';

// 질문할 수 없는 상태별 안내와 이동할 곳. 연결·분석은 모두 독서노트 관리에서 한다.
const readinessGuides: Record<Exclude<AskReadiness, 'ready'>, { message: string; action: string }> = {
  'analysis-unconfigured': { message: '분석 설정이 필요해요.', action: '독서노트 관리로 가기' },
  disconnected: { message: '질문하려면 먼저 Notion 독서노트를 연결해 주세요.', action: '독서노트 연결하기' },
  expired: { message: 'Notion 연결이 만료됐어요. 다시 연결한 뒤 질문해 주세요.', action: 'Notion 다시 연결하기' },
  'no-result': { message: '질문은 분석한 독서노트 안에서 답해요. 먼저 독서노트를 분석해 주세요.', action: '독서노트 분석하러 가기' },
};

type AskState =
  | { phase: 'idle' }
  | { phase: 'running'; trace: AskTrace }
  | { phase: 'answered'; entryId: string; trace: AskTrace }
  | { phase: 'cancelled'; trace: AskTrace }
  | { phase: 'failed'; message: string; trace: AskTrace; limit?: boolean }
  | { phase: 'interrupted' }
  | { phase: 'elsewhere' };

// 자유 질문 화면. 질문은 한 번의 POST 스트림으로 보내고, 주소·서버에는 남기지 않는다.
// 답변이 완성되면 질문을 답변 위 제목으로 옮기고 입력칸을 비운다. 취소·실패 뒤에는 입력칸에 질문을 남겨 다시 시도하게 한다.
// 완성된 답변은 질문 기록(최근 10건, 최신순)에 쌓이고, 최신 답변만 펼친다.
// demo를 주면 예시 둘러보기(/demo/ask)로 동작한다: 예시 질문 API로 보내고, 남은 횟수와 미리 받은 질문 칩을 보여준다.
export function AskScreen({ readiness: initialReadiness, storageScope, storageIdentity, storageExpiresAt,
  initialDiscovery, unavailableDiscovery, availableNoteKeys, demo }: {
  readiness: AskReadiness; storageScope?: string; storageIdentity?: string; storageExpiresAt?: number;
  initialDiscovery?: DiscoveryContext; unavailableDiscovery?: boolean; availableNoteKeys?: string[]; demo?: DemoAsk;
}) {
  const home = demo ? '/demo' : '/';
  const [remaining, setRemaining] = useState(demo?.remaining);
  // 미리 받은 질문 칩: 마지막으로 누른 칩과, 누를 때마다 올려 답변 시작으로 다시 맞추는 요청 번호.
  const [preset, setPreset] = useState<number>();
  const [revealRequest, setRevealRequest] = useState(0);
  const chipRow = useRef<HTMLDivElement>(null);
  const historyList = useRef<HTMLOListElement>(null);
  const [discovery, setDiscovery] = useState(initialDiscovery);
  const [showDiscoveryNotice, setShowDiscoveryNotice] = useState(Boolean(unavailableDiscovery));
  // 없는 발견은 가리키던 주소만 교체한다. 자유 질문은 같은 화면에서 제출할 수 있다.
  useEffect(() => {
    if (unavailableDiscovery) window.history.replaceState(null, '', appPath('/ask'));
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
  // 예시 화면은 예시 기록만 다루고, 실제 연결의 기록을 정리(삭제)하지 않는다.
  useEffect(() => {
    if (!demo) clearObsoleteQuestionStorage(storageIdentity);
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
      window.history.replaceState(null, '', appPath('/ask'));
      setState({ phase: 'failed', message: '작성한 질문은 자유 질문으로 다시 보낼 수 있어요.', trace: {} });
      if (storageIdentity && storageScope) updateRecord({ identity: storageIdentity, change: (record) => ({
        ...record, pending: { question: text, phase: 'failed' },
      }) });
    };
    try {
      const response = await fetch(appPath(demo ? '/api/demo/ask' : '/api/notion/ask'), {
        method: 'POST',
        // 서버가 이 화면을 연 연결과 현재 쿠키의 연결이 같은지 대조한다. 오래 열린 탭이 새 연결로 질문하지 않게 한다.
        headers: { 'Content-Type': 'application/json', ...(storageIdentity ? { [questionConnectionHeader]: storageIdentity } : {}) }, body: JSON.stringify({ question: text, discoveryId: discovery?.discoveryId }),
        cache: 'no-store', referrerPolicy: 'same-origin', signal: current.signal,
      });
      // 예시 질문은 서버가 알려 준 남은 횟수로 맞춘다.
      const left = Number(response.headers.get(demoRemainingHeader) ?? NaN);
      if (demo && Number.isInteger(left)) setRemaining(left);
      if (!response.ok || !response.body) {
        const failure = await response.json().catch(() => undefined) as { message?: string; connectionInvalidated?: boolean; discoveryUnavailable?: boolean; demoLimit?: boolean } | undefined;
        if (!active()) return;
        if (failure?.demoLimit) {
          setState({ phase: 'failed', message: failure.message ?? '', trace: {}, limit: true });
          remember('failed');
          return;
        }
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
          // 서버·Claude 실패로 답하지 못한 예시 질문은 서버가 횟수를 돌려주고 돌려준 뒤의 남은 횟수를 함께 보낸다.
          if (demo && askEvent.remaining !== undefined) setRemaining(askEvent.remaining);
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

  // 미리 받은 질문 칩: 저장된 답을 질문 기록 맨 위에 바로 열고(같은 질문의 이전 기록은 옮긴다), 답변 시작으로 스크롤한다.
  function showPreset(index: number) {
    const item = demo?.presets[index];
    if (!item || controller.current) return;
    const entry: HistoryEntry = { id: newEntryId(), savedAt: new Date().toISOString(), scope: storageScope ?? '', question: item.question, answer: item.answer };
    const add = (entries: HistoryEntry[]) => [entry, ...entries.filter((previous) => previous.question !== item.question)].slice(0, maximumHistory);
    const saved = storageIdentity && storageScope ? updateRecord({ identity: storageIdentity, change: (record) => ({ ...record, entries: add(record.entries) }) }) : undefined;
    setHistory((previous) => saved ? saved.entries : add(previous));
    setState({ phase: 'idle' });
    setPreset(index);
    setRevealRequest((current) => current + 1);
  }
  useEffect(() => {
    if (!revealRequest) return;
    const heading = historyList.current?.querySelector<HTMLElement>('li:first-child h2');
    if (heading) revealStart(heading, heading);
  }, [revealRequest]);
  // 답을 다 읽은 뒤 질문 칩 줄로 돌아가 지금 선택된 칩에 포커스를 둔다.
  function backToPresets() {
    if (chipRow.current) revealStart(chipRow.current, chipRow.current.querySelector<HTMLElement>('[aria-pressed=true]') ?? chipRow.current.querySelector('button'));
  }

  const guide = readiness === 'ready' ? undefined : readinessGuides[readiness];
  const retry = state.phase === 'cancelled' || state.phase === 'failed' || state.phase === 'interrupted';
  return <div className={styles.settingsHome}>
    {demo?.banner}
    <header className={styles.header}>
      <Link className={styles.wordmark} href={home}>about-me</Link>
      <Link className={styles.backLink} href={home}>← 발견으로</Link>
    </header>
    <main className={styles.discoveryHome} aria-labelledby="ask-heading">
      <h1 id="ask-heading" className={styles.discoveryTitle}>독서노트에 질문하기</h1>
      <p className={styles.askScope}>{discovery
        ? '‘' + discovery.title + '’에 이어 묻기 · 근거 노트 ' + discovery.noteCount + '건'
        : demo ? '예시 독서노트 안에서 관련 노트를 찾아 실제로 답해요.' : '마지막으로 분석한 독서노트 안에서 관련 노트를 찾아 답해요.'}</p>
      {showDiscoveryNotice && <p className={styles.summaryAlert} role="status">현재 범위에서 이 발견의 근거를 찾지 못해 자유 질문으로 이동했어요.</p>}
      {guide && <div className={styles.emptyHome}>
        <p>{guide.message}</p>
        <Link className={styles.barLink + ' ' + styles.primaryLink} href="/sources">{guide.action}</Link>
      </div>}
      {demo && demo.presets.length > 0 && <div className={styles.demoPresets}>
        <p className={styles.askHint}>미리 받은 질문 · 누르면 저장된 답을 바로 보여 드려요</p>
        <div ref={chipRow} className={styles.demoChips}>
          {demo.presets.map((item, index) => <button key={item.question} type="button" className={styles.demoChip}
            aria-pressed={preset === index} disabled={running} onClick={() => showPreset(index)}>{item.question}</button>)}
        </div>
      </div>}
      <form className={styles.askForm} onSubmit={submit}>
        <label htmlFor="ask-question">질문</label>
        <textarea id="ask-question" rows={3} maxLength={maximumQuestionLength} value={question} disabled={running || Boolean(guide)}
          placeholder="예: 예전과 최근에 AI를 어떻게 다르게 봤어?" aria-describedby="ask-hint"
          onChange={(event) => setQuestion(event.target.value)} onKeyDown={submitOnEnter} />
        <p id="ask-hint" className={styles.askHint}>Enter로 보내고, Shift+Enter로 줄을 바꿔요.</p>
        {demo && remaining !== undefined && <p className={styles.demoRemaining}>예시 자유 질문 남은 횟수 {remaining}/{demo.limit}</p>}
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
      {state.phase === 'failed' && (state.limit ? <div className={styles.emptyHome} role="alert">
        <p>{state.message}</p>
        <Link className={styles.barLink + ' ' + styles.primaryLink} href="/sources">내 노션 연결하기</Link>
      </div> : <p className={styles.summaryAlert} role="alert">{state.message}</p>)}
      {history.length > 0 && <section className={styles.askHistory} aria-labelledby="ask-history-heading">
        <h2 id="ask-history-heading" className={styles.screenReaderOnly}>질문 기록</h2>
        <ol ref={historyList} className={styles.askHistoryList}>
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
                    <AnswerPanel id={entry.id} question={entry.question} answer={entry.answer} note={earlier} focusHeading />
                    <div className={styles.askHistoryActions}>
                      {demo && demo.presets.length > 0 && <button type="button" className={styles.textButton} onClick={backToPresets}>↑ 다른 질문 고르기</button>}
                      {remove}
                    </div>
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

// 예시 둘러보기 설정: 위 고정 띠, 남은 자유 질문 횟수와 상한, 미리 받은 질문과 저장된 답.
export type DemoAsk = { banner: ReactNode; remaining: number; limit: number; presets: Array<{ question: string; answer: HistoryEntry['answer'] }> };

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
