import { normalizeSpace } from './discovery-generator';
import { comparisonPair } from './discovery-scope';
import { withNotionClient } from './notion-client';
import { readQuestionNotes } from './reading-runtime';
import type { ReadingInputNote } from './reading-runtime';
import type { CompareResponse } from './discovery-contract';
import type { Discovery, ReadNote } from './reading-contract';
import { persistConnections, runSessionWork } from './session';
import type { NotionSession } from './session';
import { formatDate } from './format';

// 저장된 인용이 같은 노트의 현재 본문에서도 확인될 때만 근거로 표시한다.
function evidenceExcerpt({ finding, note }: { finding: Discovery; note: ReadingInputNote }) {
  const storedQuote = finding.evidence.find(({ noteId }) => noteId === note.identifier)?.quote;
  const quote = storedQuote ? normalizeSpace(storedQuote) : '';
  if (!quote) return '확인한 인용이 없어요.';
  if (!normalizeSpace(note.body).includes(quote)) return '이전 인용을 지금 본문에서 찾지 못했어요.';
  const characters = Array.from(quote);
  return characters.length > 180 ? characters.slice(0, 180).join('') + '…' : quote;
}

function comparisonAnswer({ finding, notes }: { finding: Discovery; notes: ReadingInputNote[] }): CompareResponse {
  return { answer: {
    format: 'comparison', insufficient: false, summary: [], citations: [],
    notes: notes.map(({ identifier, title, date, address }) => ({ id: identifier, title, date: date ?? undefined, address })),
    columns: notes.map(({ identifier, title, date }) => ({ note: identifier, label: title ?? (date ? formatDate(date) : '독서노트') })),
    rows: [
      { aspect: '기록 날짜', cells: notes.map(({ date }) => date ? formatDate(date) : '날짜 미상') },
      { aspect: '기록 발췌', cells: notes.map((note) => evidenceExcerpt({ finding, note })) },
    ],
  } };
}

// 현재 발견이 추천한 두 페이지만 조회한다. 실패하더라도 이전 분석과 발견은 바꾸지 않는다.
export async function compareDiscovery({ session, finding, scope, signal }: {
  session: NotionSession; finding: Discovery; scope: Map<string, ReadNote>; signal: AbortSignal;
}): Promise<{ status: number; body: CompareResponse }> {
  const selected = comparisonPair({ finding, scope });
  if (!selected) return { status: 404, body: { message: '비교할 수 있는 두 시점의 근거를 찾지 못했어요.', discoveryUnavailable: true } };

  return runSessionWork({ session, run: async () => {
    const tokens = session.tokens;
    const revision = session.credentialRevision;
    const connected = () => Boolean(session.tokens && session.expiresAt > Date.now() && session.credentialRevision === revision);
    try {
      const notes = await withNotionClient({ session, signal, run: (client) => readQuestionNotes({ client, signal, selected: [...selected] }) });
      signal.throwIfAborted();
      if (!connected()) return { status: 409, body: { message: 'Notion 연결을 다시 확인해 주세요.', connectionInvalidated: true } };
      if (notes.length !== 2 || notes.some((note) => !note.date || !note.dateEvidence) || notes[0].date === notes[1].date) {
        return { status: 422, body: { message: '두 시점의 기록을 모두 확인하지 못했어요. 독서노트 접근 상태를 확인해 주세요.' } };
      }
      notes.sort((left, right) => (left.date ?? '').localeCompare(right.date ?? ''));
      return { status: 200, body: comparisonAnswer({ finding, notes }) };
    } catch {
      if (signal.aborted) return { status: 409, body: { message: '기록 비교를 취소했어요.' } };
      return connected()
        ? { status: 502, body: { message: '기록을 다시 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.' } }
        : { status: 409, body: { message: 'Notion 연결을 다시 확인해 주세요.', connectionInvalidated: true } };
    } finally {
      if (session.tokens !== tokens) {
        try { persistConnections(); } catch { /* 비교 대신 연결 상태만 메모리에 유지한다. */ }
      }
    }
  } });
}
