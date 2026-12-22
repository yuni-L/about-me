import { createHash } from 'node:crypto';
import { withNotionClient } from './notion-client';
import type { AskEvent, QuestionGenerator } from './question-contract';
import type { ReadingResult } from './reading-contract';
import { answerQuestion } from './question-pipeline';
import { readingFindings } from './reading-contract';
import { readQuestionNotes } from './reading-runtime';
import { persistConnections, runSessionWork } from './session';
import type { NotionSession } from './session';
import { discoveryScope, questionScope } from './discovery-scope';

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

// 선택 결과를 서버의 허용 목록과 다시 대조하고, 중복을 제거한 최대 20개의 페이지만 Notion에서 다시 읽어 답한다.
// 처리 순서는 question-pipeline이 맡고, 여기서는 세션 확인·Notion 본문 읽기·연결 정보 저장만 더한다.
export async function runQuestion({ session, result, question, discoveryId, signal, generator, emit }: {
  session: NotionSession; result: ReadingResult; question: string; discoveryId?: string; signal: AbortSignal;
  generator: QuestionGenerator; emit: (event: AskEvent) => void;
}) {
  return runSessionWork({ session, run: async () => {
    const credentials = session.tokens;
    const revision = session.credentialRevision;
    const connectionChanged = () => !session.tokens || session.expiresAt <= Date.now()
      || session.credentialRevision !== revision;
    try {
      const discovery = discoveryId === undefined ? undefined : discoveryScope({ result, session, discoveryId });
      return await answerQuestion({
        question, signal, generator, emit, findings: readingFindings(result), focusedFinding: discovery?.finding, focused: discoveryId !== undefined,
        scope: discoveryId === undefined ? questionScope({ result, session }) : discovery?.scope,
        scopeKey: questionStorageScope({ result, session }),
        check: () => {
          signal.throwIfAborted();
          if (connectionChanged()) throw new Error('Question session changed');
        },
        interruption: () => connectionChanged() ? { message: 'Notion 연결이 만료됐어요. 다시 연결해 주세요.', connectionInvalidated: true } : undefined,
        readNotes: ({ selected, start, onProgress }) => withNotionClient({ session, signal, run: (client) => {
          start();
          return readQuestionNotes({ client, signal, selected, onProgress });
        } }),
      });
    } finally {
      // 질문과 답변은 저장하지 않는다. MCP가 갱신하거나 만료시킨 연결 정보만 기존 저장 경로에 반영한다.
      if (session.tokens !== credentials) {
        try { persistConnections(); } catch { /* 저장 오류와 관계없이 현재 요청 결과는 유지한다. */ }
      }
    }
  } });
}
