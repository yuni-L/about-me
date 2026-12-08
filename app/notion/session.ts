import { discoveryActions, withDiscoveryIdentifiers } from './discovery-scope';
import { createHash, randomUUID } from 'node:crypto';
import type { OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { readingExclusion } from './reading-contract';
import type { Discovery, ReadingResult, ReadingStatus } from './reading-contract';
import { loadConnections, preservePreviousReading, removeSavedReading, saveConnections, saveReading } from './session-storage';
import { readsChosenView } from './source';
import type { ConnectionSummary, NotionReturnPath, ReadingScope, Source } from './source';
import { appPath } from './base-path';

export const notionSessionCookie = 'about-me-notion-browser';
export const legacyNotionSessionCookie = 'about-me-notion-session';
export const notionSessionSeconds = 8 * 60 * 60;

export type NotionAuthorization = { state: string; expiresAt: number; verifier?: string; returnPath?: NotionReturnPath };
export type NotionSession = {
  identifier: string;
  callbackAddress: URL;
  expiresAt: number;
  credentialRevision?: string;
  sources: Source[];
  busy: boolean;
  reconnect: boolean;
  clientInformation?: OAuthClientInformationMixed;
  discovery?: OAuthDiscoveryState;
  tokens?: OAuthTokens;
  authorization?: NotionAuthorization;
  reading?: ReadingStatus;
  latestReading?: ReadingResult;
};

// 브라우저에는 세션 식별자 쿠키만 보낸다. 서버 메모리는 진행 중 요청을 공유한다.
const cache = globalThis as typeof globalThis & { aboutMeNotionSessions?: Map<string, NotionSession>; aboutMeRestoredConnections?: boolean };
const sessions = cache.aboutMeNotionSessions ??= new Map<string, NotionSession>();

function pruneSessions() {
  if (!cache.aboutMeRestoredConnections) {
    cache.aboutMeRestoredConnections = true;
    for (const session of loadConnections()) {
      if (!sessions.has(session.identifier)) sessions.set(session.identifier, session);
    }
  }
  for (const [identifier, session] of sessions) {
    if (session.expiresAt <= Date.now() && !session.busy) sessions.delete(identifier);
  }
}

export function persistConnections() {
  pruneSessions();
  saveConnections(sessions.values());
}

// 앱의 연결만 해제한다. 이전 주소·분석·질문 기록은 새 계정에서 복원할 수 없다.
export function disconnectSession(session: NotionSession) {
  const previous = { ...session };
  Object.assign(session, {
    tokens: undefined, clientInformation: undefined, discovery: undefined, authorization: undefined,
    sources: [], latestReading: undefined, reading: undefined, reconnect: false, credentialRevision: randomUUID(),
  });
  try { persistConnections(); } catch (error) {
    Object.assign(session, previous);
    throw error;
  }
  // 보관 파일만 지우지 못해도 해제된 연결의 토큰을 다시 복원하지 않는다.
  try { removeSavedReading(session.identifier); } catch { return false; }
  return true;
}

function activeSessionIdentifiers() {
  const now = Date.now();
  return new Set([...sessions.values()].filter((session) => session.expiresAt > now).map((session) => session.identifier));
}

export function persistPreviousReading(session: NotionSession) {
  preservePreviousReading({ session, activeIdentifiers: activeSessionIdentifiers() });
}

// 파일이 정상적으로 교체된 뒤에만 메모리의 최근 성공 결과도 갱신한다.
export function persistCompletedReading({ session, latest }: { session: NotionSession; latest: ReadingResult }) {
  if (session.expiresAt <= Date.now() || !session.tokens) throw new Error('Reading session expired');
  persistConnections();
  const identified = withDiscoveryIdentifiers(latest);
  saveReading({ session, latest: identified, activeIdentifiers: activeSessionIdentifiers() });
  session.latestReading = identified;
}

// 만료 세션을 정리하고 세션을 시작한 앱 주소와 요청 출처가 일치하는지 확인한다.
export function getSession({ identifier, origin }: { identifier?: string; origin: string }) {
  pruneSessions();
  const session = identifier ? sessions.get(identifier) : undefined;
  if (session?.callbackAddress.origin !== origin || session.expiresAt <= Date.now()) return;
  requestViewCheck(session);
  return session;
}

// 페이지 안 표를 읽는 소스가 지금 읽는 표들의 제목. 고른 표가 있으면 그 표들, 없으면 자동으로 정한 표 하나.
function readingTableTitles({ viewIdentifier, defaultView, selectedViews }: Source) {
  if (viewIdentifier) return;
  const views = selectedViews?.length ? selectedViews : defaultView?.databaseIdentifier ? [defaultView] : [];
  const titles = views.flatMap(({ tableTitle }) => tableTitle ? [tableTitle] : []);
  return titles.length ? titles : undefined;
}

// 읽을 보기를 확인하기 전에 접근만 확인된 주소(이 기능 이전 저장값)는 대기로 돌린다.
// 화면은 대기 주소를 받으면 바로 확인을 요청하므로, 서버를 다시 시작하지 않아도 다음 요약 때 한 번 다시 확인한다.
// 마지막 분석에서 이미 노트를 내준 주소는 읽을 수 있다는 게 확인됐으므로 그대로 둔다(대기로 돌리면 질문이 잠시 막힌다).
export function requestViewCheck(session: Pick<NotionSession, 'busy' | 'sources' | 'latestReading'>) {
  if (session.busy) return;
  const contributed = new Set(session.latestReading?.notes.flatMap(({ sourceIdentifiers }) => sourceIdentifiers));
  for (const source of session.sources) {
    if (source.state === 'readable' && !source.viewIdentifier && !source.defaultViewChecked && !contributed.has(source.identifier)) source.state = 'pending';
  }
}

export function createSession(origin: string) {
  pruneSessions();
  if (sessions.size >= 32) return;
  const session: NotionSession = {
    identifier: randomUUID(),
    // 하위 경로에 띄웠으면 Notion 승인 콜백도 그 경로 아래로 받는다.
    callbackAddress: new URL(appPath('/api/notion/callback'), origin),
    expiresAt: Date.now() + notionSessionSeconds * 1000,
    sources: [],
    busy: false,
    reconnect: false,
  };
  sessions.set(session.identifier, session);
  return session;
}

// 호출부에서 동시 요청을 차단한다. 작업이 실패해도 잠금을 풀어 다시 시도할 수 있게 한다.
export async function runSessionWork<Result>({ session, run }: { session: NotionSession; run: () => Promise<Result> }) {
  session.busy = true;
  try {
    return await run();
  } finally {
    session.busy = false;
  }
}

// 마지막 분석의 주소 집합과 실제로 노트를 읽은 출처 수를 서로 구분한다.
function latestReadingScope({ result, sources }: { result: ReadingResult; sources: Source[] }): ReadingScope {
  const previous = new Set(result.sources.map(({ identifier }) => identifier));
  const current = new Set(sources.map(({ identifier }) => identifier));
  const removedSourceIdentifiers = [...previous].filter((identifier) => !current.has(identifier));
  return {
    added: [...current].filter((identifier) => !previous.has(identifier)).length,
    removed: removedSourceIdentifiers.length,
    removedSourceIdentifiers,
    analyzedSourceCount: new Set(result.notes.flatMap(({ sourceIdentifiers }) => sourceIdentifiers)).size,
  };
}

// 권한을 잃은 노트와 그 노트에 의존하는 발견만 응답에서 제외한다. 저장 결과는 그대로 둔다.
function visibleReading({ result, deniedSources }: { result: ReadingResult; deniedSources: Set<string> }) {
  if (!deniedSources.size) return result;
  // 같은 노트를 읽을 수 있는 출처가 하나라도 남아 있으면 근거로 계속 사용한다.
  const deniedNotes = new Set(result.notes.filter(({ sourceIdentifiers }) =>
    sourceIdentifiers.length > 0 && sourceIdentifiers.every((identifier) => deniedSources.has(identifier)))
    .map(({ identifier }) => identifier));
  if (!deniedNotes.size) return result;
  const isVisible = (finding: Discovery) => !finding.evidence.some(({ noteId }) => deniedNotes.has(noteId));
  return {
    ...result,
    notes: result.notes.filter(({ identifier }) => !deniedNotes.has(identifier)),
    findings: result.findings?.filter(isVisible),
    finding: result.finding && isVisible(result.finding) ? result.finding : undefined,
  };
}

// 연결 상태와 행 표시에 필요한 정보만 브라우저 응답에 담는다.
export function summarizeSession(session?: NotionSession): ConnectionSummary {
  const sources = session?.sources.map((stored) => {
    const { identifier, address, title, state, kind, viewIdentifier, tableChoices, selectedViews } = stored;
    const chosen = new Set(selectedViews?.map(({ databaseIdentifier }) => databaseIdentifier));
    const source = { identifier, address, title, state, kind, isViewLink: Boolean(viewIdentifier), readsDefaultView: readsChosenView(stored),
      tableChoices: tableChoices?.map((choice) => ({ title: choice.title, selected: chosen.has(choice.view.databaseIdentifier) })),
      readingTables: readingTableTitles(stored) };
    return { ...source, readingExclusion: readingExclusion(source) };
  }) ?? [];
  const deniedSources = new Set(sources.filter(({ state }) => state === 'unavailable').map(({ identifier }) => identifier));
  const stored = session?.tokens ? session.latestReading : undefined;
  const latestReading = stored ? visibleReading({ result: withDiscoveryIdentifiers(stored), deniedSources }) : undefined;
  // 자동 토큰 갱신과 재분석에는 유지하고, 브라우저 세션이나 자격 증명이 바뀌면 새 저장 키를 쓴다.
  // 주소 수와 무관하게 토큰·세션 만료만 본다. 주소를 모두 지워도 연결이 살아 있으면 질문 기록을 지우지 않는다.
  const questionStorage = session?.tokens && session.expiresAt > Date.now()
    ? { identity: createHash('sha256').update(JSON.stringify([session.identifier, session.credentialRevision])).digest('hex'),
      expiresAt: session.expiresAt }
    : null;
  return {
    connection: session?.tokens ? 'connected' : session?.reconnect ? 'expired' : 'disconnected',
    busy: session?.busy ?? false,
    analysisConfigured: Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
    sources,
    reading: session?.reading,
    latestReading,
    discoveryActions: latestReading && session ? discoveryActions({ result: latestReading, session }) : undefined,
    latestScope: stored && session ? latestReadingScope({ result: stored, sources: session.sources }) : undefined,
    questionStorage,
  };
}
