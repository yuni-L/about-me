// 질문 화면의 답변 렌더러: 질문 제목, 형식 안내, 글·비교표·타임라인 답변과 검증된 출처.
import type { ReactNode } from 'react';
import { formatDate } from './format';
import type { AnswerCitation, AnswerNote, AnswerView } from './question-contract';
import styles from './settings.module.css';
import { Timeline } from './timeline';

const formatLabels: Record<AnswerView['format'], string> = {
  text: '이 답변은 글로 보여 드려요',
  comparison: '이 답변은 비교표로 보여 드려요',
  timeline: '이 답변은 타임라인으로 보여 드려요',
};
// 사용자가 쓴 질문을 제목으로 두고, 선택된 형식을 작게 알린 뒤 등록된 컴포넌트 3개 중 하나로만 그린다.
// 제목이 접힌 기록의 요약(summary)에 있으면 question 없이 그 제목을 이름으로 쓴다.
// focusHeading이면 제목에 tabIndex=-1을 줘, 답을 연 화면이 제목으로 포커스를 옮길 수 있게 한다.
export function AnswerPanel({ id, question, answer, note, focusHeading = false }: { id: string; question?: string; answer: AnswerView; note?: ReactNode; focusHeading?: boolean }) {
  const notes = new Map(answer.notes.map((note) => [note.id, note]));
  return <section className={styles.answer} aria-labelledby={'answer-' + id}>
    {question !== undefined && <h2 id={'answer-' + id} className={styles.answerQuestion} tabIndex={focusHeading ? -1 : undefined}>{question}</h2>}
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

// 열 수 있는 원문 주소가 있을 때만 '원문 열기' 링크로, 없으면(예시 노트 등) 노트 이름만 보여준다.
function SourceLink({ note, name }: { note?: AnswerNote; name: string }) {
  if (!note?.address.startsWith('https://')) return <span>{name}</span>;
  return <a href={note.address} target="_blank" rel="noopener noreferrer">{name} 원문 열기</a>;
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
        <SourceLink note={note} name={noteName(note)} />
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
          <SourceLink note={note} name={column.label} />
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
        <SourceLink note={note} name={noteName(note)} />
      </> };
    })} />
    <Citations citations={answer.citations.filter((citation) => !pointNotes.has(citation.note))} notes={notes} />
  </>;
}
