// 질문 화면의 진행 단계: 서버 진행 이벤트를 모아 세로 단계와 화면 낭독 문구로 보여준다.
import type { ReactNode } from 'react';
import { formatDate } from './format';
import type { AnswerView, AskEvent, AskSelectedNote, AskStage } from './question-contract';
import styles from './settings.module.css';

const formatNames: Record<AnswerView['format'], string> = { text: '글로', comparison: '비교표로', timeline: '타임라인으로' };

// 서버가 실제로 보낸 진행만 모은다. 단계 표시는 이 값으로만 그린다.
export type AskTrace = { stage?: AskStage; selected?: AskSelectedNote[]; processed?: number; total?: number; format?: AnswerView['format'] };

// 이벤트 하나를 진행 기록에 반영한다. progress의 note는 같은 id의 칩을 실제 조회 값으로 갱신한다.
export function applyEvent(trace: AskTrace, askEvent: AskEvent): AskTrace {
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

type StepStatus = 'done' | 'current' | 'waiting';

// 서버가 보낸 실제 진행만으로 세로 단계 표시를 만든다. 서버가 건너뛴 단계(예: 고른 노트 0개)는 그리지 않는다.
export function AskProgress({ trace, finished = false }: { trace: AskTrace; finished?: boolean }) {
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

export function progressAnnouncement(trace: AskTrace) {
  if (trace.format) return '답변 형식을 정했어요';
  if (trace.stage === 'answer') return '답변 만드는 중';
  if (trace.stage === 'read') return '본문 읽는 중 ' + (trace.processed ?? 0) + ' / ' + (trace.total ?? trace.selected?.length ?? 0);
  if (trace.selected) return '노트 ' + trace.selected.length + '개를 골랐어요';
  return '관련 노트 고르는 중';
}
