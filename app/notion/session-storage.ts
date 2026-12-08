import { discoveryIdPattern } from './discovery-contract';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { OAuthClientInformationFullSchema, OAuthClientInformationSchema, OAuthTokensSchema } from '@modelcontextprotocol/sdk/shared/auth.js';
import * as z from 'zod/v4';
import type { ReadingResult } from './reading-contract';
import { publicOrigin } from './public-access';
import type { NotionSession } from './session';
import { parseSource } from './source';
import { appPath } from './base-path';

const sessionIdentifier = z.uuid();
const sourceView = z.object({ identifier: z.string().regex(/^[a-f\d]{32}$/), name: z.string().max(160).optional(),
  databaseIdentifier: z.string().regex(/^[a-f\d]{32}$/).optional(), tableTitle: z.string().max(160).optional() });
const sourceSchema = z.object({
  identifier: sessionIdentifier, address: z.string(), state: z.enum(['pending', 'readable', 'unavailable', 'error']),
  title: z.string().max(160).optional(), kind: z.enum(['page', 'database', 'data-source', 'view']).optional(),
  // 표 전체 주소에서 찾은 첫 번째 보기. 다시 시작해도 같은 보기로 읽도록 함께 보관한다.
  defaultView: sourceView.optional(),
  defaultViewChecked: z.boolean().optional(),
  // 페이지 안 표 후보(제목·첫 번째 보기)와 사용자가 고른 표의 보기.
  tableChoices: z.array(z.object({ title: z.string().max(160).optional(), view: sourceView })).max(5).optional(),
  selectedViews: z.array(sourceView).max(5).optional(),
});
const storedConnection = z.object({
  // 콜백 주소는 로컬 루프백 주소이거나, 지금 설정된 공개 주소일 때만 복원한다.
  identifier: sessionIdentifier, callbackAddress: z.string().refine((value) => {
    const callback = appPath('/api/notion/callback');
    const loopback = value.match(/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(\/.*)$/)?.[1];
    return loopback === callback || (Boolean(publicOrigin()) && value === publicOrigin() + callback);
  }),
  expiresAt: z.number().int(), sources: z.array(sourceSchema).max(20), reconnect: z.boolean(), credentialRevision: sessionIdentifier.optional(),
  tokens: OAuthTokensSchema.optional(), clientInformation: z.union([OAuthClientInformationFullSchema, OAuthClientInformationSchema]).optional(),
});
const storedConnections = z.object({ version: z.literal(1), sessions: z.array(storedConnection).max(32) });
const usage = z.object({ inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative() });
const failureCounts = z.record(z.string(), z.number().int().nonnegative());
const finding = z.object({
  discoveryId: z.string().regex(discoveryIdPattern).optional(),
  title: z.string(), kind: z.enum(['interest', 'shift']), summary: z.string(),
  evidence: z.array(z.object({ noteId: z.string(), quote: z.string().optional(), date: z.string().optional() })),
});
const reading = z.object({
  finishedAt: z.iso.datetime(), partial: z.boolean(), listed: z.number().int().nonnegative(),
  notes: z.array(z.object({
    identifier: z.string(), address: z.string(), title: z.string().max(160).optional(), date: z.string().nullable(),
    dateEvidence: z.enum(['property', 'body']).nullable(), sourceIdentifiers: z.array(sessionIdentifier),
  })),
  sources: z.array(z.object({
    identifier: sessionIdentifier, listed: z.number().int().nonnegative(), listComplete: z.boolean(), tabScopeUnverified: z.boolean(),
    issues: z.array(z.enum(['page-list-unverified', 'tab-required', 'access-unconfirmed', 'list-incomplete', 'body-incomplete', 'rate-limited'])),
  })),
  finding: finding.optional(), findings: z.array(finding).optional(), usage: usage.optional(),
  bodyReport: z.object({ failures: failureCounts, formatFailures: failureCounts.optional(), recoveredSubtrees: z.number().int().nonnegative() }).optional(),
});
const savedReading = z.object({
  sessionIdentifier, credentialRevision: sessionIdentifier.optional(), latest: reading,
});
const storedResults = z.discriminatedUnion('version', [
  savedReading.extend({ version: z.literal(1) }),
  z.object({ version: z.literal(2), sessions: z.array(savedReading).max(32) }),
]);

function outsideRepository(target: string) {
  const distance = relative(realpathSync(process.cwd()), target);
  return isAbsolute(distance) || distance === '..' || distance.startsWith('..' + sep);
}

// 설정 경로 자체와 실제 대상이 저장소 바깥이며 현재 사용자만 접근할 수 있는지 확인한다.
function stateDirectory({ create }: { create: boolean }) {
  const configured = process.env.ABOUT_ME_STATE_DIR?.trim();
  const directory = configured ? resolve(configured) : join(homedir(), '.local', 'state', 'about-me');
  if (!outsideRepository(directory)) throw new Error('Notion state directory must be outside the repository');
  if (create) mkdirSync(directory, { recursive: true, mode: 0o700 });
  const actual = realpathSync(directory);
  const info = statSync(actual);
  if (!outsideRepository(actual) || !info.isDirectory() || (info.mode & 0o077) || info.uid !== process.getuid?.()) {
    throw new Error('Notion state directory must be private');
  }
  return actual;
}

function readState(name: string, strict = false): unknown {
  try {
    const file = openSync(join(stateDirectory({ create: false }), name), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const metadata = fstatSync(file);
      if (!metadata.isFile() || metadata.uid !== process.getuid?.() || (metadata.mode & 0o077) || metadata.size > 32 * 1024 * 1024) {
        if (strict) throw new Error('Notion state file is not readable');
        return;
      }
      return JSON.parse(readFileSync(file, 'utf8'));
    } finally {
      closeSync(file);
    }
  } catch (error) {
    if (strict && !(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    return undefined;
  }
}

// 검증·실패·취소가 완료되기 전에는 마지막 정상 결과 파일을 덮지 않는다.
function writeState({ name, value }: { name: string; value: unknown }) {
  const directory = stateDirectory({ create: true });
  // 런타임의 저장소 밖 파일을 빌드 추적 대상으로 삼지 않는다.
  const temporary = join(/*turbopackIgnore: true*/ directory, '.' + randomUUID());
  try {
    const file = openSync(/*turbopackIgnore: true*/ temporary, 'wx', 0o600);
    try {
      writeFileSync(file, JSON.stringify(value));
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(temporary, join(directory, name));
  } finally {
    try { unlinkSync(temporary); } catch { /* 쓰기 성공 시 이름을 이미 바꿨다. */ }
  }
}

// 브라우저 세션과 OAuth 관련 데이터는 결과와 별도 파일에 넣는다. 진행 상태와 승인 코드는 저장하지 않는다.
export function saveConnections(sessions: Iterable<NotionSession>) {
  const active = [...sessions].filter((session) => session.expiresAt > Date.now()).map((session) => ({
    identifier: session.identifier, credentialRevision: session.credentialRevision, expiresAt: session.expiresAt,
    callbackAddress: session.callbackAddress.href, sources: session.sources, tokens: session.tokens,
    clientInformation: session.clientInformation, reconnect: session.reconnect,
  }));
  writeState({ name: 'connections.json', value: storedConnections.parse({ version: 1, sessions: active }) });
}

function readSavedReadings(strict = false) {
  const stored = readState('last-reading.json', strict);
  if (stored === undefined) return [];
  const state = storedResults.safeParse(stored);
  if (!state.success) {
    if (strict) throw new Error('Notion reading state is not readable');
    return [];
  }
  // 기존 단일 결과 파일도 그대로 읽어 다음 저장 때 세션별 형식으로 옮긴다.
  return state.data.version === 1 ? [savedReading.parse(state.data)] : state.data.sessions;
}

// 이 연결의 이전 분석만 지운다. 다른 브라우저에 해당하는 결과는 그대로 둔다.
export function removeSavedReading(identifier: string) {
  const saved = readSavedReadings(true);
  const remaining = saved.filter(({ sessionIdentifier }) => sessionIdentifier !== identifier);
  if (remaining.length !== saved.length) writeState({ name: 'last-reading.json', value: { version: 2, sessions: remaining } });
}

export function saveReading({ session, latest, activeIdentifiers }: {
  session: NotionSession; latest: ReadingResult; activeIdentifiers: ReadonlySet<string>;
}) {
  // 스키마가 허용하는 필드만 남겨 본문·모델 요청·API 키가 디스크에 섞이지 않게 한다.
  const activeReadings = readSavedReadings().filter((entry) => activeIdentifiers.has(entry.sessionIdentifier)
    && entry.sessionIdentifier !== session.identifier);
  writeState({ name: 'last-reading.json', value: storedResults.parse({
    version: 2, sessions: [...activeReadings, {
      sessionIdentifier: session.identifier, credentialRevision: session.credentialRevision, latest,
    }],
  }) });
}

// 이전 메모리 전용 버전에서 이어 온 정상 결과를 첫 새 분석 전에 한 번 이관한다.
export function preservePreviousReading({ session, activeIdentifiers }: {
  session: NotionSession; activeIdentifiers: ReadonlySet<string>;
}) {
  const latest = session.latestReading;
  if (!latest) return;
  const exists = readSavedReadings().some((entry) => entry.sessionIdentifier === session.identifier
    && entry.credentialRevision === session.credentialRevision);
  if (!exists) saveReading({ session, latest, activeIdentifiers });
}

// 디스크의 URL은 다시 정규화한다. 같은 연결의 이전 결과는 분석 당시의 출처를 기준으로 검증한다.
export function loadConnections(): NotionSession[] {
  const parsed = storedConnections.safeParse(readState('connections.json'));
  if (!parsed.success) return [];
  const results = new Map(readSavedReadings().map((entry) => [entry.sessionIdentifier, entry]));
  return parsed.data.sessions.flatMap((entry) => {
    if (entry.expiresAt <= Date.now()) return [];
    const sources = entry.sources.flatMap((source) => {
      const canonical = parseSource(source.address);
      if (!canonical) return [];
      return [{ ...source, ...canonical }];
    });
    const result = results.get(entry.identifier);
    const matchingResult = result && result.credentialRevision === entry.credentialRevision && entry.tokens ? result.latest : undefined;
    const sourceIdentifiers = new Set(matchingResult?.sources.map(({ identifier }) => identifier));
    const validNotes = matchingResult?.notes.every((note) =>
      parseSource(note.address)?.pageIdentifier === note.identifier && note.sourceIdentifiers.length > 0
      && note.sourceIdentifiers.every((identifier) => sourceIdentifiers.has(identifier)));
    const latestReading: ReadingResult | undefined = validNotes ? matchingResult : undefined;
    return [{ ...entry, callbackAddress: new URL(entry.callbackAddress), busy: false, sources, latestReading }];
  });
}
