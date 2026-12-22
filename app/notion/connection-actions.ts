import { randomUUID } from 'node:crypto';
import * as z from 'zod/v4';
import { checkSources, startAuthorization, withNotionClient } from './notion-client';
import { cancelReading, startReading } from './reading-action';
import { claudeDiscoveryGenerator } from './discovery-generator';
import { createSession, disconnectSession, runSessionWork } from './session';
import type { NotionSession } from './session';
import { notionSearchInput, searchNotion } from './notion-search';
import { maximumSources, parseSource } from './source';
import type { NotionReturnPath } from './source';

const disconnectInput = z.strictObject({ action: z.literal('disconnect') });

const sessionCapacityMessage = '연결 설정을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.';

// 주소를 검증해 현재 세션에 추가한다. 연결된 상태면 새 소스만 바로 확인한다.
async function addConnectionSource({ address, existingSession, origin }: {
  address: unknown;
  existingSession?: NotionSession;
  origin: string;
}) {
  const source = parseSource(address);
  if (!source) return { session: existingSession, status: 400, message: '독서노트가 모여 있는 Notion 주소를 입력해 주세요.' };
  const session = existingSession ?? createSession(origin);
  if (!session) return { status: 503, message: sessionCapacityMessage };

  if (session.sources.some(({ address }) => address === source.address)) {
    return { session, status: 409, message: '이미 추가한 링크예요.' };
  }
  if (session.sources.length >= maximumSources) {
    return { session, status: 400, message: '독서노트 주소는 최대 20개까지 추가할 수 있어요.' };
  }

  // 확인에 실패해도 같은 행에서 다시 시도할 수 있도록 주소를 먼저 보관한다.
  const addedSource = { ...source, identifier: randomUUID(), state: 'pending' as const };
  session.sources.push(addedSource);
  if (session.tokens) {
    await runSessionWork({ session, run: () => checkSources({ session, sources: [addedSource] }) });
  }
  return { session, writeCookie: !existingSession };
}

// 첫 연결과 재승인 조건을 구분한다. 재승인은 현재 세션에서 접근이 거절된 소스에만 허용한다.
async function requestConnectionAuthorization({ action, sourceIdentifier, existingSession, origin, returnPath }: {
  action: 'connect' | 'reauthorize';
  sourceIdentifier: unknown;
  existingSession?: NotionSession;
  origin: string;
  returnPath: NotionReturnPath;
}) {
  if (action === 'connect' && existingSession?.tokens) {
    return { session: existingSession, status: 409, message: '이미 Notion에 연결되어 있어요.' };
  }
  if (action === 'reauthorize' && (!existingSession?.tokens || !existingSession.sources.some(
    ({ identifier, state }) => identifier === sourceIdentifier && state === 'unavailable',
  ))) {
    return { session: existingSession, status: 409, message: '현재 연결에서 권한을 확인할 독서노트 주소를 찾지 못했어요.' };
  }

  const session = existingSession ?? createSession(origin);
  if (!session) return { status: 503, message: sessionCapacityMessage };
  const writeCookie = !existingSession;
  try {
    const authorizationAddress = await runSessionWork({ session, run: () => startAuthorization(session, returnPath) });
    return { session, writeCookie, authorizationAddress: authorizationAddress.href };
  } catch {
    // 승인 URL을 받지 못해도 새 세션을 유지해 다음 요청에서 다시 사용할 수 있게 한다.
    return { session, writeCookie, status: 502, message: 'Notion 승인 화면을 열지 못했어요. 다시 시도해 주세요.' };
  }
}

// 진행 중인 작업이 끝난 뒤에만 다음 액션을 허용한다. 소스는 현재 세션 목록에서만 찾는다.
export async function executeConnectionAction({ input, existingSession, origin, signal }: {
  input: Record<string, unknown>;
  signal?: AbortSignal;
  existingSession?: NotionSession;
  origin: string;
}) {
  if (input.action === 'cancel-reading' && existingSession) {
    return cancelReading({ session: existingSession, identifier: input.identifier });
  }
  if (existingSession?.busy) {
    return { session: existingSession, status: 409, message: '진행 중인 확인이 끝난 뒤 다시 시도해 주세요.' };
  }

  const { action, address, identifier: sourceIdentifier } = input;
  if (action === 'add') return addConnectionSource({ address, existingSession, origin });
  if (action === 'connect' || action === 'reauthorize') {
    // 승인 복귀 경로는 앱이 지원하는 화면만 허용한다.
    const returnPath = input.returnPath === '/sources' ? '/sources' : '/';
    return requestConnectionAuthorization({ action, sourceIdentifier, existingSession, origin, returnPath });
  }

  const session = existingSession;
  if (!session) return { status: 400, message: '연결 설정을 다시 열어 주세요.' };

  if (action === 'search') {
    const search = notionSearchInput.safeParse(input);
    if (!search.success) return { session, status: 400, message: '검색어를 1~100자로 입력해 주세요.' };
    if (!session.tokens) return { session, status: 409, message: 'Notion을 연결한 뒤 검색해 주세요.' };
    if (session.authorization && session.authorization.expiresAt > Date.now()) {
      return { session, status: 409, message: 'Notion 승인이 끝난 뒤 다시 검색해 주세요.' };
    }
    try {
      const searchResults = await runSessionWork({ session, run: () => withNotionClient({ session, signal,
        run: (client) => searchNotion({ client, query: search.data.query, signal }),
      }) });
      return { session, searchResults };
    } catch {
      return session.tokens ? { session, status: 502, message: '검색하지 못했어요. 잠시 뒤 다시 시도해 주세요.' }
        : { session, status: 409, message: 'Notion 연결이 만료됐어요. 다시 연결해 주세요.' };
    }
  }
  if (action === 'disconnect') {
    if (!disconnectInput.safeParse(input).success) return { session, status: 400, message: '연결 해제 요청을 확인해 주세요.' };
    try {
      const removed = disconnectSession(session);
      return { session, message: removed ? undefined : 'Notion 연결은 해제했지만 이전 분석을 파일에서 지우지 못했어요.' };
    } catch {
      return { session, status: 503, message: '연결 해제를 저장하지 못했어요. 다시 시도해 주세요.' };
    }
  }

  if (action === 'start-reading') {
    if (!process.env.ANTHROPIC_API_KEY?.trim()) return { session, status: 409, message: '분석 설정이 필요해요.' };
    return startReading({ session, generator: claudeDiscoveryGenerator });
  }

  if (action === 'remove' || action === 'retry') {
    const source = session.sources.find(({ identifier }) => identifier === sourceIdentifier);
    if (!source) return { session, status: 404, message: '현재 연결에서 해당 독서노트 주소를 찾을 수 없어요.' };
    if (action === 'remove') {
      session.sources = session.sources.filter((item) => item !== source);
      return { session };
    }
    if (!session.tokens) return { session, status: 409, message: 'Notion을 연결한 뒤 다시 확인해 주세요.' };
    await runSessionWork({ session, run: () => checkSources({ session, sources: [source] }) });
    return { session };
  }

  // 페이지 안 표가 여럿일 때 사용자가 고른 표만 읽도록 저장한다. 후보는 접근 확인 때 모아 두었으므로 Notion을 다시 부르지 않는다.
  if (action === 'select-tables') {
    const source = session.sources.find(({ identifier }) => identifier === sourceIdentifier);
    if (!source?.tableChoices) return { session, status: 404, message: '현재 연결에서 해당 독서노트 주소를 찾을 수 없어요.' };
    const choices = source.tableChoices;
    const tables = Array.isArray(input.tables) ? input.tables : [];
    const valid = tables.length > 0 && tables.every((index) => Number.isInteger(index) && index >= 0 && index < choices.length);
    if (!valid || new Set(tables).size !== tables.length) return { session, status: 400, message: '읽을 표를 하나 이상 골라 주세요.' };
    source.selectedViews = (tables as number[]).map((index) => choices[index].view);
    return { session };
  }

  // 승인 복귀나 대기 항목 확인에서는 아직 결과가 없는 소스만 조회한다.
  if (action === 'verify-pending' && session.tokens) {
    const pendingSources = session.sources.filter(({ state }) => state === 'pending');
    await runSessionWork({ session, run: () => checkSources({ session, sources: pendingSources }) });
    return { session };
  }

  return { session, status: 400, message: '연결 상태를 확인한 뒤 다시 시도해 주세요.' };
}
