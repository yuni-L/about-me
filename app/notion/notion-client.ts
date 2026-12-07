import { chmodSync, readFileSync, writeFileSync } from 'node:fs'; // 임시 진단
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { auth, UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { NotionAuthorization, NotionSession } from './session';
import { resultObject, readEmbeddedTableView, readSourceMetadata, sourceFailureState } from './source';
import type { NotionReturnPath, Source } from './source';

const notionOrigin = 'https://mcp.notion.com';
const endpoint = new URL('/mcp', notionOrigin);
const authorizationLifetime = 10 * 60 * 1000;

// OAuth와 MCP 요청은 Notion 공식 주소로만 보낸다. 입력한 소스 주소는 MCP 도구 인자로 전달한다.
const notionFetch: FetchLike = (input, options) => {
  const address = new URL(input);
  if (address.origin !== notionOrigin || address.username || address.password) {
    throw new Error('Unexpected MCP server');
  }
  const timeout = AbortSignal.timeout(15_000);
  const signal = options?.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  return fetch(input, { ...options, signal, redirect: 'error', cache: 'no-store' });
};

// 재승인은 별도의 PKCE 검증값을 쓰고, 새 토큰을 받기 전까지 기존 토큰을 유지한다.
function createNotionOAuthProvider({ session, authorization, onRedirect }: {
  session: NotionSession; authorization?: NotionAuthorization; onRedirect?: (address: URL) => void;
}): OAuthClientProvider {
  return {
    redirectUrl: session.callbackAddress,
    clientMetadata: {
      client_name: 'about-me',
      redirect_uris: [session.callbackAddress.href],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: 'default',
    },
    state: () => authorization?.state ?? '',
    clientInformation: () => session.clientInformation,
    saveClientInformation: (information) => { session.clientInformation = information; },
    tokens: () => authorization ? undefined : session.tokens,
    saveTokens: (tokens) => { session.tokens = tokens; },
    discoveryState: () => session.discovery,
    saveDiscoveryState: (discovery) => { session.discovery = discovery; },
    invalidateCredentials: (scope) => {
      if (authorization) return;
      if (scope === 'all' || scope === 'tokens') session.tokens = undefined;
      if (scope === 'all' || scope === 'client') session.clientInformation = undefined;
      if (scope === 'all' || scope === 'discovery') session.discovery = undefined;
    },
    redirectToAuthorization: (address) => {
      if (!onRedirect) throw new UnauthorizedError();
      if (address.origin !== notionOrigin || address.pathname !== '/authorize') throw new Error('Unexpected consent page');
      onRedirect(address);
    },
    saveCodeVerifier: (verifier) => {
      if (authorization) authorization.verifier = verifier;
    },
    codeVerifier: () => {
      if (!authorization?.verifier) throw new Error('Missing PKCE verifier');
      return authorization.verifier;
    },
  };
}

// 승인 요청마다 만료 시간이 있는 state를 만들고 SDK가 준비한 승인 화면 주소를 반환한다.
export async function startAuthorization(session: NotionSession, returnPath: NotionReturnPath = '/') {
  const authorization: NotionAuthorization = { state: randomUUID(), expiresAt: Date.now() + authorizationLifetime, returnPath };
  session.authorization = authorization;
  let nextAddress: URL | undefined;
  try {
    await auth(createNotionOAuthProvider({ session, authorization, onRedirect: (address) => { nextAddress = address; } }), {
      serverUrl: endpoint, fetchFn: notionFetch, scope: 'default',
    });
    if (!nextAddress || !authorization.verifier) throw new Error('Missing authorization redirect');
    return nextAddress;
  } catch (error) {
    session.authorization = undefined;
    throw error;
  }
}

// 세션의 state가 일치하면 토큰 교환 전에 승인 정보를 지워 같은 콜백의 재사용을 막는다.
export async function finishAuthorization({ session, parameters }: { session: NotionSession; parameters: URLSearchParams }) {
  const authorization = session.authorization;
  const returnedState = parameters.get('state');
  if (!authorization || authorization.expiresAt <= Date.now() || !returnedState || returnedState.length !== authorization.state.length
      || Buffer.byteLength(returnedState) !== Buffer.byteLength(authorization.state)
      || !timingSafeEqual(Buffer.from(returnedState), Buffer.from(authorization.state))) return 'invalid';
  session.authorization = undefined;
  if (parameters.has('error')) return 'denied';
  const code = parameters.get('code');
  const issuer = parameters.get('iss');
  if (!code || code.length > 4096 || (issuer && issuer !== notionOrigin)) return 'invalid';
  const alreadyConnected = Boolean(session.tokens);
  const result = await auth(createNotionOAuthProvider({ session, authorization }), {
    serverUrl: endpoint, authorizationCode: code, fetchFn: notionFetch,
  });
  if (result !== 'AUTHORIZED' || !session.tokens) return 'invalid';
  session.reconnect = false;
  // 이미 연결된 세션에서 권한을 다시 승인할 때 기존 결과는 범위 재확인 뒤 다시 보여준다.
  if (!alreadyConnected) {
    session.credentialRevision = randomUUID();
    session.latestReading = undefined;
  }
  resetSourceAccess(session.sources);
  return 'connected';
}

// 승인이 갱신되거나 만료되면 기존 제목과 접근 판정을 비워 소스별 확인을 다시 거치게 한다.
function resetSourceAccess(sources: Source[]) {
  for (const source of sources) {
    source.state = 'pending';
    source.title = undefined;
    source.kind = undefined;
    source.defaultView = undefined;
    source.defaultViewChecked = undefined;
  }
}

export function needsAuthorization(error: unknown) {
  return error instanceof UnauthorizedError
    || (error instanceof Error && ['InvalidGrantError', 'InvalidTokenError', 'InvalidClientError'].includes(error.constructor.name));
}

// ── 임시 진단(PR #12 실데이터 확인용, 확인 후 삭제) ──────────────────────────────
// 페이지 접근 확인 응답의 구조만 남겨 /private/tmp/about-me-fetch-shape.json(0600)에 쓴다.
// 태그·속성 이름과 개수, 주소의 스킴과 형태만 남기고 ID·제목·본문 글자는 모두 지운다.
const diagnosticPath = '/private/tmp/about-me-fetch-shape.json';
const identifierText = /[a-f\d]{8}-?[a-f\d]{4}-?[a-f\d]{4}-?[a-f\d]{4}-?[a-f\d]{12}/gi;

function maskAddress(value: string) {
  const scheme = value.match(/^\{*\s*([a-z][a-z\d+.-]*):\/\//i);
  if (!scheme) return 'TEXT';
  try {
    const address = new URL(value.replace(/^\{+|\}+$/g, '').trim());
    // collection://ID·view://ID처럼 ID가 호스트 자리에 오면 ID로 바꾸고, 하위 도메인(워크스페이스 이름)은 지운다.
    const host = /^[a-f\d-]{32,36}$/i.test(address.hostname) ? 'ID' : address.hostname.split('.').slice(-2).join('.');
    const path = address.pathname.split('/').filter(Boolean).map((part) => identifierText.test(part) ? (identifierText.lastIndex = 0, part.replace(/^.*?([a-f\d-]{32,36})$/i, 'SLUG-ID').replace(/^[a-f\d-]{32,36}$/i, 'ID')) : 'SEG');
    const query = [...address.searchParams.keys()].map((key) => key + '=' + (identifierText.test(address.searchParams.get(key) ?? '') ? 'ID' : 'VAL'));
    identifierText.lastIndex = 0;
    const braces = value.trim().startsWith('{') ? '{{}}' : '';
    return braces + scheme[1].toLowerCase() + '://' + (host ? host : '') + (path.length ? '/' + path.join('/') : '') + (query.length ? '?' + query.join('&') : '')
      + (!host && address.pathname ? '' : '');
  } catch {
    return scheme[1].toLowerCase() + '://' + value.replace(/^\{*\s*[a-z][a-z\d+.-]*:\/\//i, '').replace(identifierText, 'ID').replace(/[^/:?=&{}]/g, '').slice(0, 40) + '(raw)';
  }
}

// 본문 텍스트 안의 태그 구조: 태그별 개수와 속성 이름, 주소 속성의 형태, 맨 처음 80개 태그 순서, 본문에 맨몸으로 나온 주소 형태.
function textShape(text: string) {
  const tags: Record<string, { count: number; attributes: Record<string, string[]> }> = {};
  const order: string[] = [];
  for (const match of text.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [, closing, name, rest] = match;
    if (order.length < 80) order.push(closing + name);
    if (closing) continue;
    const tag = tags[name] ??= { count: 0, attributes: {} };
    tag.count += 1;
    for (const attribute of rest.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*"([^"]*)"/g)) {
      const shapes = tag.attributes[attribute[1]] ??= [];
      const shape = /^(?:true|false|\d+)$/.test(attribute[2]) ? attribute[2] : maskAddress(attribute[2]);
      if (!shapes.includes(shape) && shapes.length < 6) shapes.push(shape);
    }
  }
  const bareAddresses: Record<string, number> = {};
  for (const address of text.matchAll(/(?:\{\{)?[a-z][a-z\d+.-]*:\/\/[^\s"'<>)]+/gi)) {
    const shape = maskAddress(address[0]);
    bareAddresses[shape] = (bareAddresses[shape] ?? 0) + 1;
  }
  return { length: text.length, lines: text.split('\n').length, tags, order, bareAddresses };
}

// JSON 값의 구조: 키 이름과 값의 종류만. 문자열은 주소면 형태, 본문이면 태그 구조, 그 밖에는 TEXT.
function valueShape(value: unknown, depth = 0, key = ''): unknown {
  if (depth > 6) return 'DEEP';
  if (Array.isArray(value)) return { array: value.length, first: value.length ? valueShape(value[0], depth + 1) : undefined };
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([name, item]) => [name, valueShape(item, depth + 1, name)]));
  }
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    // 종류 값(page·database 등)은 짧은 영문 소문자일 때만 남긴다.
    if (key === 'type' && /^[a-z_-]{1,30}$/.test(value)) return value;
    if (/<[a-zA-Z][\w-]*[\s>]/.test(value) || value.length > 200) return { text: textShape(value) };
    return /^\{*\s*[a-z][a-z\d+.-]*:\/\//i.test(value) ? maskAddress(value) : 'TEXT';
  }
  return typeof value;
}

function resultShape(result: unknown) {
  const envelope = resultObject(result) ?? {};
  const content = Array.isArray(envelope.content) ? envelope.content : [];
  return {
    isError: Boolean(envelope.isError),
    structuredContent: envelope.structuredContent === undefined ? undefined : valueShape(envelope.structuredContent),
    content: content.map((item) => {
      const entry = resultObject(item);
      if (entry?.type !== 'text' || typeof entry.text !== 'string') return { type: entry?.type };
      try { return { type: 'text', json: valueShape(JSON.parse(entry.text)) }; } catch { return { type: 'text', plain: textShape(entry.text) }; }
    }),
  };
}

function recordFetchShape(entry: { step: string; result: unknown }) {
  // 저장소 테스트(가상 키)의 가상 응답이 실제 확인 결과와 섞이지 않게 기록하지 않는다.
  if (process.env.ANTHROPIC_API_KEY === 'about-me-test-only') return;
  try {
    let records: unknown[] = [];
    try { records = JSON.parse(readFileSync(diagnosticPath, 'utf8')); } catch { /* 첫 기록 */ }
    records = [...(Array.isArray(records) ? records : []), { at: new Date().toISOString(), step: entry.step, shape: resultShape(entry.result) }].slice(-6);
    writeFileSync(diagnosticPath, JSON.stringify(records, null, 2), { mode: 0o600 });
    chmodSync(diagnosticPath, 0o600);
  } catch { /* 진단 기록 실패는 접근 확인에 영향을 주지 않는다. */ }
}
// ── 임시 진단 끝 ──────────────────────────────────────────────────────────────

// 응답이 요청한 소스와 일치할 때만 접근을 확인한다. 토큰 문제는 연결 전체를 처리하는 호출부에 전달한다.
export async function checkSourceAccess({ client, source }: { client: Client; source: Source }) {
  try {
    const toolResult = await client.callTool({ name: 'notion-fetch', arguments: { id: source.address } }, undefined, { timeout: 12_000 });
    const details = toolResult.isError ? undefined : readSourceMetadata({ result: toolResult, source });
    source.state = toolResult.isError ? sourceFailureState(toolResult) : details ? 'readable' : 'error';
    source.title = details?.title;
    source.kind = details?.kind;
    // 보기 주소가 아니면 읽을 보기를 찾아 기억한다. 표 주소는 그 표의 첫 번째 보기, 페이지는 그 안 첫 번째 표의 첫 번째 보기.
    // 찾지 못하면 '확인했지만 보기 없음'으로 남겨 분석에서 빠진다. 조회 자체가 실패하면(권한·한도·시간 초과) 확인하지 않은 것으로 두고
    // 접근 상태가 실패 이유를 알린다.
    const needsView = source.state === 'readable' && !source.viewIdentifier;
    if (needsView && details?.kind === 'page') recordFetchShape({ step: 'page', result: toolResult }); // 임시 진단
    let view = needsView ? details?.defaultView : undefined;
    if (needsView && details?.embeddedTable) {
      const tableResult = await client.callTool({ name: 'notion-fetch', arguments: { id: details.embeddedTable } }, undefined, { timeout: 12_000 });
      if (tableResult.isError) {
        source.state = sourceFailureState(tableResult);
        source.defaultView = undefined;
        source.defaultViewChecked = undefined;
        return;
      }
      recordFetchShape({ step: 'embedded-table', result: tableResult }); // 임시 진단
      view = readEmbeddedTableView(tableResult);
    }
    source.defaultView = view;
    source.defaultViewChecked = needsView || undefined;
  } catch (error) {
    if (needsAuthorization(error)) throw error;
    source.state = sourceFailureState(error);
    source.defaultView = undefined;
    source.defaultViewChecked = undefined;
  }
}

// 기존 OAuth 연결을 재사용하며 취소하거나 작업이 끝나면 MCP 연결을 닫는다.
export async function withNotionClient<Result>({ session, signal, run }: {
  session: NotionSession; signal?: AbortSignal; run: (client: Client) => Promise<Result>;
}) {
  signal?.throwIfAborted();
  const transport = new StreamableHTTPClientTransport(endpoint, {
    authProvider: createNotionOAuthProvider({ session }), fetch: (input, options) => notionFetch(input, {
      ...options, signal: signal && options?.signal ? AbortSignal.any([signal, options.signal]) : signal ?? options?.signal,
    }),
  });
  const client = new Client({ name: 'about-me', version: '0.1.0' });
  try {
    await client.connect(transport, { timeout: 12_000, signal });
    return await run(client);
  } catch (error) {
    if (!signal?.aborted && (needsAuthorization(error) || !session.tokens)) {
      session.tokens = undefined;
      session.reconnect = true;
      resetSourceAccess(session.sources);
    }
    throw error;
  } finally {
    await client.close().catch(() => undefined);
  }
}

// 한 MCP 연결로 요청받은 소스만 접근 확인한다.
export async function checkSources({ session, sources }: { session: NotionSession; sources: Source[] }) {
  if (!session.tokens || !sources.length) return;
  try {
    await withNotionClient({ session, run: async (client) => {
      for (const source of sources) await checkSourceAccess({ client, source });
    } });
  } catch {
    if (session.tokens) for (const source of sources) source.state = 'error';
  }
}
