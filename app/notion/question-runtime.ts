import { createHash } from 'node:crypto';
import { DiscoveryGenerationError } from './discovery-generator';
import { withNotionClient } from './notion-client';
import { addUsage, maximumQuestionNotes } from './question-contract';
import type { AnswerView, AskEvent, QuestionCandidate, QuestionGenerator } from './question-contract';
import type { AnalysisUsage, Discovery, ReadNote, ReadingResult } from './reading-contract';
import { readQuestionNotes } from './reading-runtime';
import { persistConnections, runSessionWork } from './session';
import type { NotionSession } from './session';
import { discoveryScope, questionScope } from './discovery-scope';

export { questionScope };

// 브라우저 저장값을 같은 분석·접근 범위에서만 복원한다. 원래 식별자는 화면에 보내지 않는다.
export function questionStorageScope({ result, session }: { result: ReadingResult; session: NotionSession }) {
  const scope = questionScope({ result, session });
  if (!scope.size) return;
  const key = [session.identifier, session.credentialRevision, result.finishedAt, [...scope.keys()].sort()];
  return createHash('sha256').update(JSON.stringify(key)).digest('hex');
}

// 지금 범위의 노트를 연결 값과 묶은 해시로만 화면에 보낸다. 화면은 기록의 노트 ID를 같은 방식으로 해시해 대조한다.
export function questionNoteKeys({ result, session, identity }: { result: ReadingResult; session: NotionSession; identity: string }) {
  return [...questionScope({ result, session }).keys()].map((noteId) => createHash('sha256').update(JSON.stringify([identity, noteId])).digest('hex'));
}

function selectedNote({ identifier, date, title }: ReadNote) {
  return { id: identifier, date: date ?? undefined, title };
}

// 제목을 수집하기 전 분석도 사용할 수 있도록 검증된 발견 제목을 관련 노트의 검색 단서로 보탠다.
function questionCandidates({ scope, findings, focusedFinding }: {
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

// 선택 결과를 서버의 허용 목록과 다시 대조하고, 중복을 제거한 최대 20개의 페이지만 읽는다.
export async function runQuestion({ session, result, question, discoveryId, signal, generator, emit }: {
  session: NotionSession; result: ReadingResult; question: string; discoveryId?: string; signal: AbortSignal;
  generator: QuestionGenerator; emit: (event: AskEvent) => void;
}) {
  return runSessionWork({ session, run: async () => {
    let usage: AnalysisUsage | undefined;
    const credentials = session.tokens;
    const revision = session.credentialRevision;
    const connectionChanged = () => !session.tokens || session.expiresAt <= Date.now()
      || session.credentialRevision !== revision;
    const checkSession = () => {
      signal.throwIfAborted();
      if (connectionChanged()) throw new Error('Question session changed');
    };
    try {
      checkSession();
      emit({ type: 'stage', stage: 'search' });
      const discovery = discoveryId === undefined ? undefined : discoveryScope({ result, session, discoveryId });
      const scope = discoveryId === undefined ? questionScope({ result, session }) : discovery?.scope;
      if (!scope?.size) {
        emit({ type: 'error', message: '현재 범위에서 물어볼 근거 기록을 찾지 못했어요.', discoveryUnavailable: discoveryId !== undefined || undefined });
        return;
      }
      // 이어 묻기는 해당 발견만 검색 단서로 사용한다. 후보에 없는 모델 응답은 아래에서 다시 버린다.
      const findings = result.findings ?? (result.finding ? [result.finding] : []);
      const candidates = questionCandidates({ scope, findings, focusedFinding: discovery?.finding });
      const selection = await generator.selectNotes({ question, candidates, signal });
      usage = selection.usage;
      checkSession();
      const selected = [...new Set(selection.identifiers)].flatMap((identifier) => scope.get(identifier) ?? []).slice(0, maximumQuestionNotes);
      emit({ type: 'selected', notes: selected.map(selectedNote) });
      const notes = selected.length ? await withNotionClient({ session, signal, run: (client) => {
        checkSession();
        emit({ type: 'stage', stage: 'read' });
        emit({ type: 'progress', processed: 0, total: selected.length });
        return readQuestionNotes({ client, signal, selected, onProgress: (processed, note) => {
          checkSession();
          emit({ type: 'progress', processed, total: selected.length, note: note && selectedNote(note) });
        } });
      } }) : [];
      checkSession();
      let answer: AnswerView = { format: 'text', insufficient: true, notes: [], citations: [],
        paragraphs: ['질문에 답할 근거가 충분하지 않아요. 질문을 조금 더 구체적으로 적어 보세요.'] };
      if (notes.length) {
        emit({ type: 'stage', stage: 'answer' });
        const generated = await generator.answer({ question, notes, signal });
        checkSession();
        answer = generated.answer;
        usage = addUsage(usage, generated.usage);
      }
      // 모델이 쓴 답변에서 검증을 통과하거나 강등된 형식만 화면에 확정해서 보낸다.
      emit({ type: 'format', format: answer.format });
      emit({ type: 'answer', answer, usage, scope: questionStorageScope({ result, session }) });
    } catch (error) {
      if (signal.aborted) return;
      const modelError = error instanceof DiscoveryGenerationError ? error : undefined;
      const connectionInvalidated = connectionChanged();
      emit({ type: 'error', message: connectionInvalidated
        ? 'Notion 연결이 만료됐어요. 다시 연결해 주세요.'
        : modelError?.message ?? '질문에 답하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
      usage: addUsage(usage, modelError?.usage), connectionInvalidated: connectionInvalidated || undefined });
    } finally {
      // 질문과 답변은 저장하지 않는다. MCP가 갱신하거나 만료시킨 연결 정보만 기존 저장 경로에 반영한다.
      if (session.tokens !== credentials) {
        try { persistConnections(); } catch { /* 저장 오류와 관계없이 현재 요청 결과는 유지한다. */ }
      }
    }
  } });
}
