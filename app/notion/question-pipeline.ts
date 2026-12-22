import { DiscoveryGenerationError } from './discovery-generator';
import { addUsage, maximumQuestionNotes } from './question-contract';
import type { AnswerView, AskEvent, QuestionCandidate, QuestionGenerator, QuestionNote } from './question-contract';
import type { AnalysisUsage, Discovery, ReadNote } from './reading-contract';

// 질문 한 건의 처리 순서(노트 고르기 → 고른 노트 본문 읽기 → 답변 검증)를 노트 출처와 분리해 둔다.
// 실제 질문은 Notion에서 본문을 다시 읽고(question-runtime), 예시 둘러보기는 저장된 예시 노트 본문을 넣는다.
// 이 모듈은 세션·Notion을 알지 않는다.

export function selectedNote({ identifier, date, title }: ReadNote) {
  return { id: identifier, date: date ?? undefined, title };
}

// 제목을 수집하기 전 분석도 사용할 수 있도록 검증된 발견 제목을 관련 노트의 검색 단서로 보탠다.
export function questionCandidates({ scope, findings, focusedFinding }: {
  scope: Map<string, ReadNote>; findings: Discovery[]; focusedFinding?: Discovery;
}): QuestionCandidate[] {
  const hints = new Map<string, Set<string>>();
  for (const finding of focusedFinding ? [focusedFinding] : findings) {
    // 명시적으로 선택한 발견은 현재 범위에 남은 근거에만 제목을 보탠다.
    if (!focusedFinding && !finding.evidence.every(({ noteId }) => scope.has(noteId))) continue;
    for (const { noteId } of finding.evidence) {
      if (!scope.has(noteId)) continue;
      const titles = hints.get(noteId) ?? new Set<string>();
      titles.add(finding.title);
      hints.set(noteId, titles);
    }
  }
  return [...scope.values()].map(({ identifier, date, title }) => ({
    identifier, date, title, hints: [...(hints.get(identifier) ?? [])],
  }));
}

// 고른 노트의 본문을 읽는 방법. start는 읽기를 실제로 시작할 때 한 번 부르고, onProgress로 진행을 알린다.
export type QuestionNoteReader = (input: {
  selected: ReadNote[]; signal: AbortSignal; start: () => void; onProgress: (processed: number, note?: ReadNote) => void;
}) => Promise<QuestionNote[]>;

export type QuestionOutcome = 'answered' | 'failed' | 'aborted';

// 선택 결과를 허용 범위(scope)와 다시 대조하고, 중복을 제거한 최대 20개의 노트만 읽어 답한다.
// check는 단계마다 불러 취소·연결 변경을 확인하고, interruption이 값을 주면 오류 문구를 그것으로 바꾼다.
// 결과는 답변 완료·실패·취소 중 하나로 돌려줘 호출부가 횟수 환급 등을 정할 수 있게 한다.
export async function answerQuestion({ question, scope, findings, focusedFinding, focused, scopeKey, signal, generator, emit, readNotes,
  check = () => signal.throwIfAborted(), interruption = () => undefined }: {
  question: string; scope?: Map<string, ReadNote>; findings: Discovery[]; focusedFinding?: Discovery; focused: boolean; scopeKey?: string;
  signal: AbortSignal; generator: QuestionGenerator; emit: (event: AskEvent) => void; readNotes: QuestionNoteReader;
  check?: () => void; interruption?: () => { message: string; connectionInvalidated: true } | undefined;
}): Promise<QuestionOutcome> {
  let usage: AnalysisUsage | undefined;
  try {
    check();
    emit({ type: 'stage', stage: 'search' });
    if (!scope?.size) {
      emit({ type: 'error', message: '현재 범위에서 물어볼 근거 기록을 찾지 못했어요.', discoveryUnavailable: focused || undefined });
      return 'failed';
    }
    // 이어 묻기는 해당 발견만 검색 단서로 사용한다. 후보에 없는 모델 응답은 아래에서 다시 버린다.
    const candidates = questionCandidates({ scope, findings, focusedFinding });
    const selection = await generator.selectNotes({ question, candidates, signal });
    usage = selection.usage;
    check();
    const selected = [...new Set(selection.identifiers)].flatMap((identifier) => scope.get(identifier) ?? []).slice(0, maximumQuestionNotes);
    emit({ type: 'selected', notes: selected.map(selectedNote) });
    const notes = selected.length ? await readNotes({ selected, signal,
      start: () => {
        check();
        emit({ type: 'stage', stage: 'read' });
        emit({ type: 'progress', processed: 0, total: selected.length });
      },
      onProgress: (processed, note) => {
        check();
        emit({ type: 'progress', processed, total: selected.length, note: note && selectedNote(note) });
      },
    }) : [];
    check();
    let answer: AnswerView = { format: 'text', insufficient: true, notes: [], citations: [],
      paragraphs: ['질문에 답할 근거가 충분하지 않아요. 질문을 조금 더 구체적으로 적어 보세요.'] };
    if (notes.length) {
      emit({ type: 'stage', stage: 'answer' });
      const generated = await generator.answer({ question, notes, signal });
      check();
      answer = generated.answer;
      usage = addUsage(usage, generated.usage);
    }
    // 모델이 쓴 답변에서 검증을 통과하거나 강등된 형식만 화면에 확정해서 보낸다.
    emit({ type: 'format', format: answer.format });
    emit({ type: 'answer', answer, usage, scope: scopeKey });
    return 'answered';
  } catch (error) {
    if (signal.aborted) return 'aborted';
    const modelError = error instanceof DiscoveryGenerationError ? error : undefined;
    const interrupted = interruption();
    emit({ type: 'error', message: interrupted?.message ?? modelError?.message ?? '질문에 답하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
      usage: addUsage(usage, modelError?.usage), connectionInvalidated: interrupted?.connectionInvalidated });
    return 'failed';
  }
}
