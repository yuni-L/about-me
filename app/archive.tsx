'use client';

import { useEffect, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import {
  AnswerView, Button, CompareView, css, DemoScenario, DiscoveriesView, Icon,
  NoteDate, NoteExcerpt, ProgressView, QuestionForm, SourceLink, StartView, Status,
} from './archive-views';
import { answerFor, coverageStats, demoTotal, discoveries, freeQuestions, notes, topicsFor } from './demo-notes';
import type { Answer, Coverage, Discovery, Scenario } from './demo-notes';
import styles from './archive.module.css';

type Screen = 'start' | 'progress' | 'discoveries' | 'compare' | 'ask';
type Landing = 'start' | 'discoveries' | 'compare';
type Result = { coverage: Coverage; analyzedAt: string };
type QuestionMode = 'free' | Discovery;
type Question = { text: string } & (
  { status: 'running'; step: number } |
  { status: 'cancelled' } |
  { status: 'answered'; answer: Answer }
);
type Overlay = { type: 'connection' } | { type: 'topic'; topic: string } | { type: 'note'; id: string; topic?: string };
type Notice = { text: string; kind: 'cancelled' | 'empty' | 'failure' };

const questionStages = {
  free: ['『독서노트』 전체에서 찾는 중', '근거 기록 읽는 중', '출처와 형식 확인 중'],
  follow: ['발견 근거 다시 읽는 중', '답변 정리 중', '출처와 형식 확인 중'],
};

export function Archive() {
  const [screen, setScreen] = useState<Screen>('start');
  const [connected, setConnected] = useState(false);
  const [scenario, setScenario] = useState<Scenario>('normal');
  const [result, setResult] = useState<Result>();
  const [analysisStep, setAnalysisStep] = useState(0);
  const [notice, setNotice] = useState<Notice>();
  const [overlay, setOverlay] = useState<Overlay>();
  const [askBack, setAskBack] = useState<Landing>('start');
  const [mode, setMode] = useState<QuestionMode>('free');
  const [lastDiscovery, setLastDiscovery] = useState<Discovery>('change');
  const [draft, setDraft] = useState('');
  const [homeDraft, setHomeDraft] = useState('');
  const [question, setQuestion] = useState<Question>();
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const main = useRef<HTMLElement>(null);
  const previousScreen = useRef<Screen>('start');
  const coverage = result?.coverage ?? 'normal';

  function stopWork() {
    if (timer.current !== null) clearInterval(timer.current);
    timer.current = null;
  }

  useEffect(() => () => {
    if (timer.current !== null) clearInterval(timer.current);
  }, []);

  useEffect(() => {
    if (previousScreen.current === screen) return;
    previousScreen.current = screen;
    window.scrollTo(0, 0);
    main.current?.querySelector('h1')?.focus({ preventScroll: true });
  }, [screen]);

  function startAnalysis(selectedScenario = scenario) {
    stopWork();
    setNotice(undefined);
    setAnalysisStep(0);
    setScreen('progress');
    let step = 0;
    timer.current = setInterval(() => {
      step += 1;
      if (step === 1 && (selectedScenario === 'empty' || selectedScenario === 'failure')) {
        stopWork();
        setScreen(result ? 'discoveries' : 'start');
        setNotice(selectedScenario === 'empty'
          ? { kind: 'empty', text: '읽을 수 있는 노트가 없어요. 연결한 독서노트를 확인해 주세요.' }
          : { kind: 'failure', text: '독서노트를 읽는 중 오류가 발생했어요. 다시 시도할 수 있어요.' });
        return;
      }
      if (step === 4) {
        stopWork();
        const now = new Intl.DateTimeFormat('ko-KR', {
          month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
        }).format(new Date());
        setResult({ coverage: selectedScenario === 'partial' ? 'partial' : 'normal', analyzedAt: now });
        setScreen('discoveries');
        return;
      }
      setAnalysisStep(step);
    }, 580);
  }

  function cancelAnalysis() {
    stopWork();
    setScreen(result ? 'discoveries' : 'start');
    setNotice({ kind: 'cancelled', text: result ? '다시 분석을 취소했어요. 이전 발견을 그대로 보여드려요.' : '분석을 취소했어요. 독서노트 연결은 유지했어요.' });
  }

  function resetConnection() {
    stopWork();
    setOverlay(undefined);
    setConnected(false);
    setResult(undefined);
    setNotice(undefined);
    setScenario('normal');
    setHomeDraft('');
    setLastDiscovery('change');
    setScreen('start');
  }

  function submitQuestion(text: string, questionMode: QuestionMode = mode) {
    if (!text.trim()) return;
    stopWork();
    setDraft(text);
    setQuestion({ text, status: 'running', step: 0 });
    const answer = !result && scenario === 'empty' ? 'insufficient' : answerFor(text.trim(), questionMode === 'free' ? undefined : questionMode);
    let step = 0;
    timer.current = setInterval(() => {
      step += 1;
      if (step === 3) {
        stopWork();
        setQuestion({ text, status: 'answered', answer });
      } else {
        setQuestion({ text, status: 'running', step });
      }
    }, 500);
  }

  function openQuestion(questionMode: QuestionMode, text?: string) {
    stopWork();
    setOverlay(undefined);
    setConnected(true);
    setAskBack(screen === 'progress' ? result ? 'discoveries' : 'start' : screen === 'ask' ? askBack : screen);
    setMode(questionMode);
    if (questionMode !== 'free') setLastDiscovery(questionMode);
    setQuestion(undefined);
    setDraft('');
    setScreen('ask');
    if (text) submitQuestion(text, questionMode);
  }

  function switchMode(questionMode: QuestionMode) {
    if (questionMode === mode) return;
    stopWork();
    setQuestion(undefined);
    setDraft('');
    setMode(questionMode);
  }

  function openComparison() {
    setOverlay(undefined);
    setScreen('compare');
  }

  const readCount = result ? coverageStats(coverage).read : scenario === 'empty' ? 0 : demoTotal;
  const focusDiscovery = mode === 'free' ? undefined : discoveries[mode];
  const scope = focusDiscovery
    ? '발견 “' + focusDiscovery.title + '”의 근거 ' + focusDiscovery.ids.length + '건'
    : '『독서노트』 전체 · 노트 ' + readCount + '건';
  const suggestions = focusDiscovery ? [focusDiscovery.question] : freeQuestions;
  const askForm = <QuestionForm value={draft} onChange={setDraft} onSubmit={submitQuestion} busy={question?.status === 'running'}
    placeholder={mode === 'free' ? '독서노트 전체에 직접 물어보기' : '이 발견에 대해 직접 물어보기'} />;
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
        {connected && <span className={styles.conn}>『독서노트』 연결됨</span>}
        {screen === 'discoveries' && <Button small className="desktop-change" onClick={() => setOverlay({ type: 'connection' })}>연결 변경</Button>}
        {screen !== 'ask' && <Button tone="outline" small className="free-btn" onClick={() => openQuestion('free')}><Icon name="ask" />자유 질문</Button>}
      </div>
    </header>
    <main id="main" tabIndex={-1} ref={main} className={css('inner', 'main')}>
      <div className={css('page', screen === 'progress' && 'narrow', screen === 'ask' && 'ask')}>
        {(screen === 'start' || screen === 'discoveries') && notice && <>
          <Status warn={notice.kind !== 'cancelled'}>{notice.text}</Status>
          {notice.kind === 'failure' && <Button tone="outline" onClick={() => {
            setScenario('normal');
            startAnalysis('normal');
          }}>다시 시도</Button>}
        </>}
        {screen === 'start' && <StartView connected={connected} scenario={scenario}
          connect={() => { setConnected(true); setNotice(undefined); }} analyze={() => startAnalysis()}
          ask={() => openQuestion('free')} changeScenario={setScenario} />}
        {screen === 'progress' && <ProgressView step={analysisStep} scenario={scenario} refreshing={Boolean(result)} cancel={cancelAnalysis} />}
        {screen === 'discoveries' && result && <>
          <DiscoveriesView coverage={coverage} analyzedAt={result.analyzedAt} compare={openComparison} follow={openQuestion}
            openNote={(id) => setOverlay({ type: 'note', id })} openTopic={(topic) => setOverlay({ type: 'topic', topic })}
            refresh={() => startAnalysis()} changeConnection={() => setOverlay({ type: 'connection' })} questionForm={homeForm} />
          <DemoScenario value={scenario} onChange={setScenario} />
        </>}
        {screen === 'compare' && <CompareView back={() => setScreen('discoveries')} follow={() => openQuestion('change')} />}
        {screen === 'ask' && <>
          <div className={styles['ask-top']}><Button small className="backbtn" onClick={() => {
            stopWork();
            setScreen(askBack);
          }}><Icon name="back" />{askBack === 'start' ? '처음으로' : askBack === 'compare' ? '비교로' : '발견으로'}</Button></div>
          <h1 tabIndex={-1}>독서노트에 질문하기</h1>
          <div className={styles.seg} role="group" aria-label="질문 방식">
            <button type="button" className={css('seg-btn', mode === 'free' && 'on')} aria-pressed={mode === 'free'} onClick={() => switchMode('free')}>자유 질문</button>
            <button type="button" className={css('seg-btn', mode !== 'free' && 'on')} aria-pressed={mode !== 'free'} disabled={!result} onClick={() => switchMode(lastDiscovery)}>발견에 이어 묻기</button>
          </div>
          {!result && <p className={styles.fine}>첫 분석으로 발견이 생기면 이어서 물어볼 수 있어요.</p>}
          <p className={styles.scope}><span className={styles.label}>범위</span>{scope}</p>
          {(!question || question.status === 'answered') && <div className={styles.sugs}>
            <p className={styles.label}>이렇게 물어볼 수 있어요</p>
            {suggestions.map((text) => <Button key={text} tone="sug" onClick={() => submitQuestion(text)}>{text}</Button>)}
          </div>}
          {askForm}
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
            {question.status === 'answered' && <AnswerView answer={question.answer} coverage={coverage} readCount={readCount} />}
          </>}
        </>}
      </div>
    </main>
    <ArchiveOverlay overlay={overlay} coverage={coverage} close={() => setOverlay(undefined)} update={setOverlay}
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
  const selection = overlay?.type === 'note' ? overlay.id : overlay?.type === 'topic' ? overlay.topic : overlay?.type;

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
    const topic = topicsFor(coverage).find(({ key }) => key === overlay.topic);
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
      <ul className={styles.tlist}>{topic.ids.map((id) => <li key={id}>
        <button type="button" className={styles['tlist-row']} onClick={() => update({ type: 'note', id, topic: topic.key })}>
          <NoteDate note={notes[id]} /><span className={styles.grow}>『{notes[id].title}』</span><Icon name="arrow" />
        </button>
      </li>)}</ul>
    </div>;
  } else if (overlay?.type === 'note') {
    const note = notes[overlay.id];
    const topic = overlay.topic;
    const isTimelineNote = !topic;
    body = <div className={styles['sheet-content']}>
      <span className={styles.grab} aria-hidden="true" />
      {topic && <Button small className="backbtn" onClick={() => update({ type: 'topic', topic })}><Icon name="back" />목록으로</Button>}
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
