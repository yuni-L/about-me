import { randomUUID } from 'node:crypto';
import { DiscoveryGenerationError } from './discovery-generator';
import { withNotionClient } from './notion-client';
import { readingActive, readingExclusion } from './reading-contract';
import type { DiscoveryGenerator, ReadingStatus } from './reading-contract';
import { readNotionNotes } from './reading-runtime';
import { readsChosenView } from './source';
import { persistCompletedReading, persistConnections, persistPreviousReading } from './session';
import type { NotionSession } from './session';

const runtime = globalThis as typeof globalThis & { aboutMeReadingRuns?: Map<string, AbortController> };
const controllers = runtime.aboutMeReadingRuns ??= new Map<string, AbortController>();

// 목록·본문을 읽고 생성 결과까지 검증한 뒤에만 마지막 성공 결과를 바꾼다.
async function performReading({ session, status, controller, generator }: {
  session: NotionSession; status: ReadingStatus; controller: AbortController; generator: DiscoveryGenerator;
}) {
  const { signal } = controller;
  const sources = session.sources.slice();
  try {
    const result = await withNotionClient({ session, signal, run: (client) => readNotionNotes({ client, signal, sources, status }) });
    signal.throwIfAborted();
    status.read = result.notes.length;
    if (!result.notes.length) {
      status.phase = 'failed';
      status.message = '읽은 노트가 없어요. 주소와 접근 범위를 확인해 주세요.';
      return;
    }
    const notes = result.notes.map(({ body: _body, ...note }) => note);
    status.phase = 'analyzing';
    const { discoveries: findings, usage } = await generator.generate({ notes: result.notes, signal });
    status.usage = usage;
    signal.throwIfAborted();
    // 읽기가 성공하고 취소가 없을 때만 결과를 교체한다. 원문 본문은 결과에 포함하지 않는다.
    try {
      persistCompletedReading({ session, latest: { finishedAt: new Date().toISOString(), listed: status.listed, notes,
        sources: result.sources, partial: result.sources.some((source) => source.issues.length > 0), findings, bodyReport: status.bodyReport, usage } });
    } catch {
      status.phase = 'failed';
      status.message = '이번 결과를 저장하지 못했어요. 이전 결과는 남아 있어요.';
      return;
    }
    status.phase = 'completed';
  } catch (error) {
    if (error instanceof DiscoveryGenerationError) status.usage = error.usage;
    status.phase = signal.aborted ? 'cancelled' : 'failed';
    status.message = signal.aborted ? '읽기를 취소했어요.'
      : error instanceof DiscoveryGenerationError ? error.message
        : session.tokens ? '독서노트를 읽지 못했어요. 잠시 뒤 다시 시도해 주세요.' : 'Notion 연결이 만료됐어요. 다시 연결해 주세요.';
    if (!session.tokens) {
      try { persistConnections(); } catch { /* 기존 화면에는 다시 연결이 필요하다는 상태를 유지한다. */ }
    }
  } finally {
    if (controllers.get(session.identifier) === controller) {
      // 읽기 도중 갱신한 토큰은 작업 실패나 취소와 별개로 다음 실행에서도 사용한다.
      if (session.tokens && (status.phase === 'failed' || status.phase === 'cancelled')) {
        try { persistConnections(); } catch { /* 읽기 결과의 실패 또는 취소 상태를 유지한다. */ }
      }
      controllers.delete(session.identifier);
      session.busy = false;
    }
  }
}

// 실행은 브라우저 세션마다 하나만 시작한다. POST는 즉시 응답하고 GET에서 진행을 읽는다.
export function startReading({ session, generator }: { session: NotionSession; generator: DiscoveryGenerator }) {
  // 화면 요약·목록 읽기와 같은 기준: 탭 주소이거나 첫 번째 보기를 찾은 표 주소가 하나라도 있어야 시작한다.
  if (!session.tokens || !session.sources.some((source) => !readingExclusion({ ...source, isViewLink: Boolean(source.viewIdentifier),
    readsDefaultView: readsChosenView(source) }))) {
    return { session, status: 409, message: '노트를 찾은 독서노트 주소를 먼저 추가해 주세요.' };
  }
  if (session.busy) return { session, status: 409, message: '진행 중인 확인이 끝난 뒤 다시 시도해 주세요.' };
  try {
    persistConnections();
    persistPreviousReading(session);
  } catch {
    return { session, status: 503, message: '분석 결과를 보관할 저장 위치를 열지 못했어요.' };
  }
  const status: ReadingStatus = { identifier: randomUUID(), phase: 'list', listed: 0, processed: 0, total: 0 };
  const controller = new AbortController();
  controllers.set(session.identifier, controller);
  session.reading = status;
  session.busy = true;
  void performReading({ session, status, controller, generator });
  return { session, status: 202 };
}

// 이전 실행의 취소 요청이 새 읽기 작업을 중단하지 않도록 현재 실행 ID를 대조한다.
export function cancelReading({ session, identifier }: { session: NotionSession; identifier: unknown }) {
  const status = session.reading;
  if (!status || status.identifier !== identifier || !readingActive(status)) return { session };
  const controller = controllers.get(session.identifier);
  if (!controller) return { session };
  status.phase = 'cancelling';
  controller.abort();
  return { session, status: 202 };
}
