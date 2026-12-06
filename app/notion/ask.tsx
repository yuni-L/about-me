'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { formatDate } from './format';
import type { AnswerCitation, AnswerNote, AnswerView, AskEvent, AskReadiness, AskStage } from './question-contract';
import { maximumQuestionLength } from './question-contract';
import styles from './settings.module.css';

const stages: Array<{ stage: AskStage; label: string }> = [
  { stage: 'search', label: '관련 노트 찾기' },
  { stage: 'read', label: '본문 읽기' },
  { stage: 'answer', label: '답변 만들기' },
];

const formatLabels: Record<AnswerView['format'], string> = {
  text: '이 답변은 글로 보여 드려요',
  comparison: '이 답변은 비교표로 보여 드려요',
  timeline: '이 답변은 타임라인으로 보여 드려요',
};

// 질문할 수 없는 상태별 안내와 이동할 곳. 연결·분석은 모두 소스 관리에서 한다.
const readinessGuides: Record<Exclude<AskReadiness, 'ready'>, { message: string; action: string }> = {
  'analysis-unconfigured': { message: '분석 설정이 필요해요.', action: '소스 관리로 가기' },
  disconnected: { message: '질문하려면 먼저 Notion 독서노트를 연결해 주세요.', action: '독서노트 연결하기' },
  expired: { message: 'Notion 연결이 만료됐어요. 다시 연결한 뒤 질문해 주세요.', action: 'Notion 다시 연결하기' },
  'no-result': { message: '질문은 분석한 독서노트 안에서 답해요. 먼저 독서노트를 분석해 주세요.', action: '독서노트 분석하러 가기' },
};

type AskState =
  | { phase: 'idle' }
  | { phase: 'running'; stage?: AskStage }
  | { phase: 'answered'; answer: AnswerView }
  | { phase: 'cancelled' }
  | { phase: 'failed'; message: string };

// 자유 질문 화면. 질문은 한 번의 POST 스트림으로 보내고, 질문·답변은 저장하거나 주소에 남기지 않는다.
// 취소·실패 뒤에도 입력한 질문을 그대로 두어 다시 시도할 수 있게 한다.
export function AskScreen({ readiness }: { readiness: AskReadiness }) {
  const [question, setQuestion] = useState('');
  const [state, setState] = useState<AskState>({ phase: 'idle' });
  const controller = useRef<AbortController | null>(null);

  // 화면을 떠나면(클라이언트 이동·브라우저 이탈·BFCache 보관) 진행 중인 질문을 끊는다. 늦게 온 응답은 이 화면에 반영하지 않는다.
  // BFCache로 보관됐다가 돌아오면 React 상태가 그대로 복원되므로, 끊은 질문은 '취소됨'으로 바꿔 진행 중으로 남지 않게 한다.
  useEffect(() => {
    const stop = () => {
      const active = controller.current;
      controller.current = null;
      active?.abort();
      return Boolean(active);
    };
    const leave = () => { if (stop()) setState({ phase: 'cancelled' }); };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted && !controller.current) setState((previous) => previous.phase === 'running' ? { phase: 'cancelled' } : previous);
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', restore);
      stop();
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || controller.current || readiness !== 'ready') return;
    const current = new AbortController();
    controller.current = current;
    // 취소되거나 다음 질문으로 바뀐 시도의 결과는 화면에 반영하지 않는다.
    const active = () => controller.current === current && !current.signal.aborted;
    setState({ phase: 'running' });
    try {
      const response = await fetch('/api/notion/ask', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: text }),
        cache: 'no-store', referrerPolicy: 'same-origin', signal: current.signal,
      });
      if (!response.ok || !response.body) {
        const failure = await response.json().catch(() => undefined) as { message?: string } | undefined;
        if (active()) setState({ phase: 'failed', message: failure?.message || '질문을 보내지 못했어요. 다시 시도해 주세요.' });
        return;
      }
      const finished = await readEvents({ body: response.body, signal: current.signal, onEvent: (askEvent) => {
        if (!active()) return;
        if (askEvent.type === 'stage') setState({ phase: 'running', stage: askEvent.stage });
        else if (askEvent.type === 'answer') setState({ phase: 'answered', answer: askEvent.answer });
        else setState({ phase: 'failed', message: askEvent.message });
      } });
      // 답변이나 오류 없이 스트림이 끝나면 실패로 알린다.
      if (!finished && active()) setState({ phase: 'failed', message: '답변을 끝까지 받지 못했어요. 다시 시도해 주세요.' });
    } catch {
      if (active()) setState({ phase: 'failed', message: '질문을 처리하지 못했어요. 다시 시도해 주세요.' });
    } finally {
      if (controller.current === current) controller.current = null;
    }
  }

  function cancel() {
    const active = controller.current;
    controller.current = null;
    active?.abort();
    setState({ phase: 'cancelled' });
  }

  const running = state.phase === 'running';
  const guide = readiness === 'ready' ? undefined : readinessGuides[readiness];
  return <div className={styles.settingsHome}>
    <header className={styles.header}>
      <Link className={styles.wordmark} href="/">about-me</Link>
      <Link className={styles.backLink} href="/">← 발견으로</Link>
    </header>
    <main className={styles.discoveryHome} aria-labelledby="ask-heading">
      <h1 id="ask-heading" className={styles.discoveryTitle}>독서노트에 질문하기</h1>
      <p className={styles.askScope}>마지막으로 분석한 독서노트 안에서 관련 노트를 찾아 답해요.</p>
      {guide && <div className={styles.emptyHome}>
        <p>{guide.message}</p>
        <Link className={styles.barLink + ' ' + styles.primaryLink} href="/sources">{guide.action}</Link>
      </div>}
      <form className={styles.askForm} onSubmit={submit}>
        <label htmlFor="ask-question">질문</label>
        <textarea id="ask-question" rows={3} maxLength={maximumQuestionLength} value={question} disabled={running || Boolean(guide)}
          placeholder="예: 예전과 최근에 AI를 어떻게 다르게 봤어?" onChange={(event) => setQuestion(event.target.value)} />
        <div className={styles.summaryActions}>
          {running
            // 두 버튼을 서로 다른 요소로 두고 취소 클릭의 기본 동작을 막는다. 같은 요소가 submit으로 바뀌면 그 클릭이 질문을 다시 보낸다.
            ? <button key="cancel" type="button" className={styles.barButton} onClick={(event) => { event.preventDefault(); cancel(); }}>취소</button>
            : <button key="submit" type="submit" className={styles.barButton + ' ' + styles.primary} disabled={!question.trim() || Boolean(guide)}>
                {state.phase === 'cancelled' || state.phase === 'failed' ? '다시 묻기' : '질문하기'}
              </button>}
        </div>
      </form>
      {running && <ol className={styles.askStages} aria-label="진행 단계">
        {stages.map(({ stage, label }, index) => {
          const currentIndex = state.stage ? stages.findIndex((item) => item.stage === state.stage) : -1;
          const status = index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'waiting';
          return <li key={stage} data-status={status} aria-current={status === 'current' ? 'step' : undefined}>{label}</li>;
        })}
      </ol>}
      <p className={styles.screenReaderOnly} role="status">{running ? stages.find((item) => item.stage === state.stage)?.label ?? '질문 보내는 중' : ''}</p>
      {state.phase === 'cancelled' && <p className={styles.summaryAlert} role="alert">질문을 취소했어요. 질문은 그대로 남겨 두었어요.</p>}
      {state.phase === 'failed' && <p className={styles.summaryAlert} role="alert">{state.message}</p>}
      {state.phase === 'answered' && <AnswerPanel answer={state.answer} />}
    </main>
  </div>;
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

// 선택된 형식을 작게 알리고, 등록된 컴포넌트 3개 중 하나로만 그린다.
function AnswerPanel({ answer }: { answer: AnswerView }) {
  const notes = new Map(answer.notes.map((note) => [note.id, note]));
  return <section className={styles.answer} aria-labelledby="answer-heading">
    <h2 id="answer-heading" className={styles.screenReaderOnly}>답변</h2>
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

function ComparisonAnswer({ answer, notes }: { answer: Extract<AnswerView, { format: 'comparison' }>; notes: NotesById }) {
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

function TimelineAnswer({ answer, notes }: { answer: Extract<AnswerView, { format: 'timeline' }>; notes: NotesById }) {
  return <>
    <Paragraphs paragraphs={answer.summary} />
    <ol className={styles.timeline} aria-label="시점별 생각">
      {answer.points.map((point) => {
        const note = notes.get(point.note);
        return <li key={point.note}>
          <span className={styles.findingDate}>{formatDate(point.date)}</span>
          <span>{point.perspective}</span>
          <SourceLink note={note} label={noteName(note) + ' 원문 열기'} />
        </li>;
      })}
    </ol>
    <Citations citations={answer.citations} notes={notes} />
  </>;
}
