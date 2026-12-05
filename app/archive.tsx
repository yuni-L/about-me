'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import {
  AnswerView, Button, CompareView, css, DemoScenario, DiscoveriesView, Icon,
  NoteDate, NoteExcerpt, ProgressView, QuestionForm, SourceLink, StartView, Status,
} from './archive-views';
import {
  comparisonAddress, currentAddress, currentNavigationEntry, questionAddress, resolveArchiveRoute, writeNavigation,
} from './archive-navigation';
import type { NavigationEntry, QuestionMode } from './archive-navigation';
import {
  connectionStatus, createDemoSession, demoDiscoveries, readDemoSession, writeDemoSession,
} from './demo-session';
import type { ConnectionStatus, DemoSession } from './demo-session';
import { answerFor, coverageStats, demoTotal, discoveries, freeQuestions, notes, topicsFor } from './demo-notes';
import type { Answer, Coverage, Discovery, Scenario } from './demo-notes';
import styles from './archive.module.css';

type Question = { text: string } & (
  { status: 'running'; step: number } |
  { status: 'cancelled' } |
  { status: 'failed' } |
  { status: 'answered'; answer: Answer }
);
type Overlay = { type: 'connection' } | { type: 'topic'; topicKey: string } | { type: 'note'; noteIdentifier: string; topicKey?: string };
type Notice = { text: string; kind: 'cancelled' | 'empty' | 'failure' };
type Work = { controller: AbortController; timer: ReturnType<typeof setInterval> };
type PendingNavigation = {
  address: string;
  entry: NavigationEntry;
  submission?: { text: string; questionMode: QuestionMode };
};

const questionStages = {
  free: ['『독서노트』 전체에서 찾는 중', '근거 기록 읽는 중', '출처와 형식 확인 중'],
  follow: ['발견 근거 다시 읽는 중', '답변 정리 중', '출처와 형식 확인 중'],
};

const analysisTimeFormat = new Intl.DateTimeFormat('ko-KR', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});

export function Archive({ initialSession, initialConnectionStatus }: {
  initialSession?: DemoSession;
  initialConnectionStatus: ConnectionStatus;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [session, setSession] = useState(initialSession);
  const [connection, setConnection] = useState(initialConnectionStatus);
  const [scenario, setScenario] = useState<Scenario>('normal');
  const [analysisStep, setAnalysisStep] = useState<number>();
  const [notice, setNotice] = useState<Notice>();
  const [linkNotice, setLinkNotice] = useState('');
  const [overlay, setOverlay] = useState<Overlay>();
  const [backTarget, setBackTarget] = useState<NavigationEntry['backTarget']>();
  const [lastDiscovery, setLastDiscovery] = useState<Discovery>('change');
  const [draft, setDraft] = useState('');
  const [homeDraft, setHomeDraft] = useState('');
  const [question, setQuestion] = useState<Question>();
  const activeWork = useRef<Work | null>(null);
  const pendingNavigation = useRef<PendingNavigation | null>(null);
  const panelEntries = useRef(new Map<string, Overlay>());
  const addressAtLastNavigation = useRef('');
  const main = useRef<HTMLElement>(null);
  const previousScreen = useRef<string | undefined>(undefined);
  const result = connection === 'connected' ? session?.result : undefined;
  const availableDiscoveries = result?.discoveryKeys ?? [];
  const coverage = result?.coverage ?? 'normal';
  const route = resolveArchiveRoute({ pathname, searchParams, availableDiscoveries });
  const mode = route.screen === 'ask' ? route.mode : 'free';
  const screen = route.screen !== 'home' ? route.screen : analysisStep !== undefined ? 'progress' : result ? 'discoveries' : 'start';
  const query = searchParams.toString();

  const stopWork = useCallback(() => {
    if (!activeWork.current) return;
    activeWork.current.controller.abort();
    clearInterval(activeWork.current.timer);
    activeWork.current = null;
  }, []);

  // Reset execution when the address changes. Browser history restores screens without submitting work.
  const leaveScreen = useCallback(() => {
    stopWork();
    pendingNavigation.current = null;
    setAnalysisStep(undefined);
    setQuestion(undefined);
    setDraft('');
    setNotice(undefined);
    setLinkNotice('');
  }, [stopWork]);

  const syncSession = useCallback(() => {
    const latestSession = readDemoSession();
    const status = connectionStatus(latestSession, Date.now());
    setSession(latestSession);
    setConnection(status);
    return status;
  }, []);

  useEffect(() => {
    addressAtLastNavigation.current = currentAddress();
    const currentEntry = currentNavigationEntry();
    setBackTarget(currentEntry.backTarget);

    function restoreHistory() {
      const address = currentAddress();
      if (address !== addressAtLastNavigation.current) {
        leaveScreen();
        addressAtLastNavigation.current = address;
        syncSession();
      }
      const entry = currentNavigationEntry();
      setBackTarget(entry.backTarget);
      setOverlay(entry.panelKey ? panelEntries.current.get(entry.panelKey) : undefined);
    }

    function restorePage(event: PageTransitionEvent) {
      if (!event.persisted) return;
      restoreHistory();
      syncSession();
    }

    window.addEventListener('popstate', restoreHistory);
    window.addEventListener('pagehide', leaveScreen);
    window.addEventListener('pageshow', restorePage);

    // A panel belongs to its original document and cannot survive a reload.
    if (currentEntry.panelKey && !panelEntries.current.has(currentEntry.panelKey)) window.history.back();

    return () => {
      stopWork();
      window.removeEventListener('popstate', restoreHistory);
      window.removeEventListener('pagehide', leaveScreen);
      window.removeEventListener('pageshow', restorePage);
    };
  }, [leaveScreen, stopWork, syncSession]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.pathname !== pathname || url.searchParams.toString() !== query || currentAddress() === route.address) return;
    if (route.unavailable) {
      setLinkNotice(route.screen === 'ask'
        ? '현재 독서노트에서 해당 발견을 찾을 수 없어 자유 질문을 열었어요.'
        : '현재 독서노트에서 비교할 발견을 찾을 수 없어 홈으로 이동했어요.');
    }
    const entry = route.screen === 'ask' ? currentNavigationEntry() : {};
    if (route.screen === 'home' && pathname !== '/') {
      pendingNavigation.current = { address: route.address, entry };
      router.replace(route.address, { scroll: false });
    } else {
      writeNavigation({ address: route.address, entry, replace: true });
      addressAtLastNavigation.current = route.address;
      setBackTarget(entry.backTarget);
    }
  }, [pathname, query, route.address, route.screen, route.unavailable, router]);

  const submitAfterNavigation = useEffectEvent((submission: NonNullable<PendingNavigation['submission']>) => {
    submitQuestion(submission);
  });

  // Record the origin only after App Router has installed the destination history entry.
  useEffect(() => {
    const address = pathname + (query ? '?' + query : '');
    if (address !== currentAddress()) return;
    const pending = pendingNavigation.current;
    if (pending?.address === address) {
      pendingNavigation.current = null;
      addressAtLastNavigation.current = address;
      window.history.replaceState({ aboutMeNavigation: pending.entry }, '');
      setBackTarget(pending.entry.backTarget);
      if (pending.submission) submitAfterNavigation(pending.submission);
    } else if (backTarget && !currentNavigationEntry().backTarget) {
      // Restoring an older route can replace custom history data after a reload.
      window.history.replaceState({ aboutMeNavigation: { backTarget } }, '');
    }
  }, [pathname, query, backTarget]);

  useEffect(() => {
    if (mode !== 'free') setLastDiscovery(mode);
  }, [mode]);

  useEffect(() => {
    if (previousScreen.current === screen) return;
    const hadPreviousScreen = previousScreen.current !== undefined;
    previousScreen.current = screen;
    if (hadPreviousScreen) {
      window.scrollTo(0, 0);
      main.current?.querySelector('h1')?.focus({ preventScroll: true });
    }
  }, [screen]);

  function updateSession(nextSession?: DemoSession) {
    writeDemoSession(nextSession);
    setSession(nextSession);
    setConnection(connectionStatus(nextSession, Date.now()));
  }

  // Abort both the pending work and any callback already queued for an abandoned address.
  function runSteps({ interval, onStep }: { interval: number; onStep: (step: number) => void }) {
    stopWork();
    const startAddress = currentAddress();
    const controller = new AbortController();
    let step = 0;
    const timer = setInterval(() => {
      if (controller.signal.aborted) return;
      if (startAddress !== currentAddress()) {
        stopWork();
        return;
      }
      step += 1;
      onStep(step);
    }, interval);
    activeWork.current = { controller, timer };
  }

  // Keep the last successful result until the replacement has completed all demo stages.
  function startAnalysis(selectedScenario = scenario) {
    const currentSession = readDemoSession();
    if (!currentSession || connectionStatus(currentSession, Date.now()) !== 'connected') {
      syncSession();
      return;
    }
    setNotice(undefined);
    setLinkNotice('');
    setAnalysisStep(0);
    runSteps({ interval: 580, onStep: (step) => {
      if (step === 1 && (selectedScenario === 'empty' || selectedScenario === 'failure')) {
        stopWork();
        setAnalysisStep(undefined);
        setNotice(selectedScenario === 'empty'
          ? { kind: 'empty', text: '읽을 수 있는 노트가 없어요. 연결한 독서노트를 확인해 주세요.' }
          : { kind: 'failure', text: '독서노트를 읽는 중 오류가 발생했어요. 다시 시도할 수 있어요.' });
        return;
      }
      if (step === 4) {
        stopWork();
        setAnalysisStep(undefined);
        const latestSession = readDemoSession();
        if (latestSession?.connectionExpiresAt !== currentSession.connectionExpiresAt || connectionStatus(latestSession, Date.now()) !== 'connected') {
          syncSession();
          return;
        }
        updateSession({
          ...currentSession,
          result: { coverage: selectedScenario === 'partial' ? 'partial' : 'normal', analyzedAt: Date.now(), discoveryKeys: [...demoDiscoveries] },
        });
        return;
      }
      setAnalysisStep(step);
    } });
  }

  function cancelAnalysis() {
    stopWork();
    setAnalysisStep(undefined);
    setNotice({ kind: 'cancelled', text: result ? '다시 분석을 취소했어요. 이전 발견을 그대로 보여드려요.' : '분석을 취소했어요. 독서노트 연결은 유지했어요.' });
  }

  function connectDemo() {
    updateSession(createDemoSession(Date.now()));
    setNotice(undefined);
  }

  function resetConnection() {
    leaveScreen();
    panelEntries.current.clear();
    closePanel();
    updateSession();
    setScenario('normal');
    setHomeDraft('');
    setLastDiscovery('change');
  }

  // Draw question text and responses from memory only, even on a successful run.
  function submitQuestion({ text, questionMode = mode, selectedScenario = scenario }: {
    text: string; questionMode?: QuestionMode; selectedScenario?: Scenario;
  }) {
    if (!text.trim()) return;
    if (connectionStatus(readDemoSession(), Date.now()) !== 'connected') {
      syncSession();
      return;
    }
    setDraft(text);
    setQuestion({ text, status: 'running', step: 0 });
    const answer = !result && selectedScenario === 'empty' ? 'insufficient' : answerFor(text.trim(), questionMode === 'free' ? undefined : questionMode);
    runSteps({ interval: 500, onStep: (step) => {
      if (step === 1 && selectedScenario === 'failure') {
        stopWork();
        setQuestion({ text, status: 'failed' });
        return;
      }
      if (step === 3) {
        stopWork();
        setQuestion({ text, status: 'answered', answer });
      } else {
        setQuestion({ text, status: 'running', step });
      }
    } });
  }

  // Navigation from a panel replaces its invisible history entry so Back returns to its host screen.
  function navigate({ address, replace = false, entry, submission }: PendingNavigation & { replace?: boolean }) {
    leaveScreen();
    setOverlay(undefined);
    const shouldReplace = replace || Boolean(currentNavigationEntry().panelKey);
    if (new URL(address, window.location.href).pathname === window.location.pathname) {
      writeNavigation({ address, entry, replace: shouldReplace });
      setBackTarget(entry.backTarget);
      addressAtLastNavigation.current = address;
      return;
    }
    pendingNavigation.current = { address, entry, submission };
    if (shouldReplace) router.replace(address, { scroll: false });
    else router.push(address, { scroll: false });
  }

  function openQuestion(questionMode: QuestionMode, text?: string) {
    if (questionMode !== 'free') setLastDiscovery(questionMode);
    navigate({
      address: questionAddress(questionMode),
      entry: { backTarget: route.screen === 'compare' ? 'compare' : 'home' },
      submission: text ? { text, questionMode } : undefined,
    });
  }

  function switchMode(questionMode: QuestionMode) {
    if (questionMode === mode) return;
    navigate({ address: questionAddress(questionMode), replace: true, entry: { backTarget } });
  }

  function goBack() {
    if (backTarget) {
      leaveScreen();
      window.history.back();
    } else navigate({ address: '/', entry: {} });
  }

  function openComparison() {
    navigate({ address: comparisonAddress, entry: { backTarget: 'home' } });
  }

  // Topic → note → topic updates one panel entry, leaving the address and history depth unchanged.
  function showPanel(panel: Overlay) {
    const entry = currentNavigationEntry();
    const existingPanelKey = entry.panelKey;
    if (existingPanelKey) {
      panelEntries.current.set(existingPanelKey, panel);
    } else {
      const panelKey = String(window.crypto.getRandomValues(new Uint32Array(1))[0]);
      panelEntries.current.set(panelKey, panel);
      writeNavigation({ address: currentAddress(), entry: { ...entry, panelKey }, replace: false });
    }
    setOverlay(panel);
  }

  function closePanel() {
    const { panelKey } = currentNavigationEntry();
    if (panelKey) {
      window.history.back();
    }
    setOverlay(undefined);
  }

  const followTarget = mode !== 'free' ? mode : availableDiscoveries.includes(lastDiscovery) ? lastDiscovery : availableDiscoveries[0];
  const readCount = result ? coverageStats(coverage).read : scenario === 'empty' ? 0 : demoTotal;
  const focusDiscovery = mode === 'free' ? undefined : discoveries[mode];
  const scope = focusDiscovery
    ? '발견 “' + focusDiscovery.title + '”의 근거 ' + focusDiscovery.ids.length + '건'
    : '『독서노트』 전체 · 노트 ' + readCount + '건';
  const suggestions = focusDiscovery ? [focusDiscovery.question] : freeQuestions;
  const homeForm = <QuestionForm value={homeDraft} onChange={setHomeDraft} onSubmit={(text) => {
    openQuestion('free', text);
    setHomeDraft('');
  }} placeholder="독서노트 전체에 자유 질문하기" short />;

  return <div className={styles.shell}>
    <a href="#main" className={styles.jump}>본문 바로가기</a>
    <header className={styles.top}>
      <div className={styles.inner}>
        <span className={styles.brand}>about-me</span>
        <span className={styles['demo-note']}>가상 독서노트 · 시안</span>
        <span className={styles.grow} />
        {connection === 'connected' && <span className={styles.conn}>『독서노트』 연결됨</span>}
        {screen === 'discoveries' && <Button small className="desktop-change" onClick={() => showPanel({ type: 'connection' })}>연결 변경</Button>}
        {screen !== 'ask' && <Button tone="outline" small className="free-btn" onClick={() => openQuestion('free')}><Icon name="ask" />자유 질문</Button>}
      </div>
    </header>
    <main id="main" tabIndex={-1} ref={main} className={css('inner', 'main')}>
      <div className={css('page', screen === 'progress' && 'narrow', screen === 'ask' && 'ask')}>
        {linkNotice && <Status warn>{linkNotice}</Status>}
        {(screen === 'start' || screen === 'discoveries') && notice && <>
          <Status warn={notice.kind !== 'cancelled'}>{notice.text}</Status>
          {notice.kind === 'failure' && <Button tone="outline" onClick={() => {
            setScenario('normal');
            startAnalysis('normal');
          }}>다시 시도</Button>}
        </>}
        {screen === 'start' && <StartView connected={connection === 'connected'} scenario={scenario}
          connect={connectDemo} analyze={() => startAnalysis()} ask={() => openQuestion('free')} changeScenario={setScenario} />}
        {screen === 'progress' && <ProgressView step={analysisStep ?? 0} scenario={scenario} refreshing={Boolean(result)} cancel={cancelAnalysis} />}
        {screen === 'discoveries' && result && <>
          <DiscoveriesView coverage={coverage} analyzedAt={analysisTimeFormat.format(result.analyzedAt)} availableDiscoveries={availableDiscoveries}
            compare={openComparison} follow={openQuestion} openNote={(noteIdentifier) => showPanel({ type: 'note', noteIdentifier })} openTopic={(topicKey) => showPanel({ type: 'topic', topicKey })}
            refresh={() => startAnalysis()} changeConnection={() => showPanel({ type: 'connection' })} questionForm={homeForm} />
          <DemoScenario value={scenario} onChange={setScenario} />
        </>}
        {screen === 'compare' && <CompareView back={goBack} backLabel={backTarget ? '발견으로' : '홈으로'} follow={() => openQuestion('change')} />}
        {screen === 'ask' && <>
          <div className={styles['ask-top']}><Button small className="backbtn" onClick={goBack}><Icon name="back" />
            {backTarget === 'compare' ? '비교로' : backTarget === 'home' ? result ? '발견으로' : '처음으로' : '홈으로'}
          </Button></div>
          <h1 tabIndex={-1}>독서노트에 질문하기</h1>
          <div className={styles.seg} role="group" aria-label="질문 방식">
            <button type="button" className={css('seg-btn', mode === 'free' && 'on')} aria-pressed={mode === 'free'} onClick={() => switchMode('free')}>자유 질문</button>
            <button type="button" className={css('seg-btn', mode !== 'free' && 'on')} aria-pressed={mode !== 'free'} disabled={!followTarget}
              onClick={() => { if (followTarget) switchMode(followTarget); }}>발견에 이어 묻기</button>
          </div>
          {connection !== 'connected' ? <>
            <Status warn>{connection === 'expired' ? '독서노트 연결이 만료됐어요. 다시 연결해 주세요.' : '질문하려면 독서노트를 연결해 주세요.'}</Status>
            <Button tone="outline" onClick={connectDemo}>{connection === 'expired' ? '데모 독서노트 다시 연결' : '데모 독서노트 연결'}</Button>
          </> : <>
            {!result && <p className={styles.fine}>첫 분석으로 발견이 생기면 이어서 물어볼 수 있어요.</p>}
            <p className={styles.scope}><span className={styles.label}>범위</span>{scope}</p>
            {(!question || question.status === 'answered') && <div className={styles.sugs}>
              <p className={styles.label}>이렇게 물어볼 수 있어요</p>
              {suggestions.map((text) => <Button key={text} tone="sug" onClick={() => submitQuestion({ text })}>{text}</Button>)}
            </div>}
            <QuestionForm value={draft} onChange={setDraft} onSubmit={(text) => submitQuestion({ text })} busy={question?.status === 'running'}
              placeholder={mode === 'free' ? '독서노트 전체에 직접 물어보기' : '이 발견에 대해 직접 물어보기'} />
            {question && <>
              <section className={styles['qa-q']} aria-label="질문">
                <p className={styles.label}>질문</p><p className={styles['q-text']}>{question.text}</p>
              </section>
              {question.status === 'running' && <div className={styles.running}>
                <span className={styles.spin} aria-hidden="true" />
                <span className={styles.grow} role="status">{questionStages[mode === 'free' ? 'free' : 'follow'][question.step]}</span>
                <Button small onClick={() => { stopWork(); setDraft(question.text); setQuestion({ text: question.text, status: 'cancelled' }); }}>취소</Button>
              </div>}
              {question.status === 'cancelled' && <Status>질문을 취소했어요. 입력한 질문을 다시 보낼 수 있어요.</Status>}
              {question.status === 'failed' && <>
                <Status warn>답변을 준비하는 중 오류가 발생했어요. 입력한 질문을 다시 보낼 수 있어요.</Status>
                <Button tone="outline" onClick={() => { setScenario('normal'); submitQuestion({ text: question.text, selectedScenario: 'normal' }); }}>다시 시도</Button>
              </>}
              {question.status === 'answered' && <AnswerView answer={question.answer} coverage={coverage} readCount={readCount} />}
            </>}
          </>}
        </>}
      </div>
    </main>
    <ArchiveOverlay overlay={overlay} coverage={coverage} close={closePanel} update={showPanel}
      compare={openComparison} follow={() => openQuestion('change')} reset={resetConnection} />
  </div>;
}

function ArchiveOverlay({ overlay, coverage, close, update, compare, follow, reset }: {
  overlay?: Overlay; coverage: Coverage; close: () => void; update: (overlay: Overlay) => void;
  compare: () => void; follow: () => void; reset: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const open = Boolean(overlay);
  const selection = overlay?.type === 'note' ? overlay.noteIdentifier : overlay?.type === 'topic' ? overlay.topicKey : overlay?.type;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  useEffect(() => {
    if (selection) heading.current?.focus();
  }, [selection]);

  function dismissBackdrop(event: MouseEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
  }

  let body: ReactNode;
  if (overlay?.type === 'connection') {
    body = <div className={styles['dialog-body']}>
      <h2 id="overlay-title" ref={heading} tabIndex={-1}>다른 독서노트를 연결할까요?</h2>
      <p className={styles.sub}>연결을 바꾸면 새 독서노트의 분석을 시작할 수 있어요.</p>
      <div className={css('row', 'end')}><Button onClick={close}>계속 보기</Button><Button tone="primary" onClick={reset}>연결 바꾸기</Button></div>
    </div>;
  } else if (overlay?.type === 'topic') {
    const topic = topicsFor(coverage).find(({ key }) => key === overlay.topicKey);
    if (topic) body = <div className={styles['sheet-content']}>
      <span className={styles.grab} aria-hidden="true" />
      <div className={styles['sheet-head']}>
        <div className={styles.grow}>
          <p className={styles.label}>반복 관심사{coverage === 'partial' && ' · 부분 분석 기준'}</p>
          <h2 id="overlay-title" ref={heading} tabIndex={-1} className={styles['sheet-title']}>{topic.title}</h2>
          <p className={styles.fine}>노트 {topic.ids.length}건</p>
        </div>
        <Button small onClick={close}>닫기</Button>
      </div>
      <ul className={styles.tlist}>{topic.ids.map((noteIdentifier) => <li key={noteIdentifier}>
        <button type="button" className={styles['tlist-row']} onClick={() => update({ type: 'note', noteIdentifier, topicKey: topic.key })}>
          <NoteDate note={notes[noteIdentifier]} /><span className={styles.grow}>『{notes[noteIdentifier].title}』</span><Icon name="arrow" />
        </button>
      </li>)}</ul>
    </div>;
  } else if (overlay?.type === 'note') {
    const note = notes[overlay.noteIdentifier];
    const topicKey = overlay.topicKey;
    const isTimelineNote = !topicKey;
    body = <div className={styles['sheet-content']}>
      <span className={styles.grab} aria-hidden="true" />
      {topicKey && <Button small className="backbtn" onClick={() => update({ type: 'topic', topicKey })}><Icon name="back" />목록으로</Button>}
      <div className={styles['sheet-head']}>
        <div className={styles.grow}>
          <p className={styles.label}>근거 미리보기</p>
          <h2 id="overlay-title" ref={heading} tabIndex={-1} className={styles['sheet-title']}>『{note.title}』</h2>
        </div>
        <Button small onClick={close}>닫기</Button>
      </div>
      <NoteDate large note={note} />
      <p className={styles.fine}>{note.kind}</p>
      <NoteExcerpt note={note} />
      <SourceLink note={note} primary />
      {isTimelineNote && <div className={styles['disc-actions']}>
        <Button tone="outline" small onClick={compare}>근거 비교</Button>
        <Button tone="outline" small onClick={follow}>이어 묻기</Button>
      </div>}
    </div>;
  }

  return <dialog ref={dialog} className={overlay?.type === 'connection' ? styles.dialog : styles.sheet} aria-labelledby="overlay-title"
    onCancel={(event) => { event.preventDefault(); close(); }} onClick={dismissBackdrop}>
    {body}
  </dialog>;
}
