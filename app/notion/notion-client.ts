import { randomUUID, timingSafeEqual } from 'node:crypto';
import { auth, UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { NotionAuthorization, NotionSession } from './session';
import { readEmbeddedTable, readSourceMetadata, sourceFailureState } from './source';
import type { NotionReturnPath, Source, TableChoice } from './source';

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
  // 같은 계정인지 직접 판별하지 않는다. MCP SDK가 토큰 응답을 표준 OAuth 필드로만 남겨 워크스페이스·사용자 식별자가
  // 들어오지 않고, 계정을 묻는 MCP 도구는 실제 연결 없이 존재와 응답 형식을 확인할 수 없다.
  // 대신 연결이 살아 있는 중의 재승인은 같은 연결로 보고(질문 기록·분석 결과 유지, 소스는 다시 확인),
  // 만료 뒤 다시 연결하면 다른 계정일 수 있으므로 credentialRevision을 새로 만들어 이전 결과와 질문 기록을 쓰지 않는다.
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
    // 사용자가 고른 표는 남겨 두고, 다시 확인할 때 후보에 그 표가 있으면 선택을 유지한다.
    clearViews({ source, keepSelected: true });
  }
}

// SDK의 재승인이 필요한 오류만 연결 갱신 경로로 보낸다.
export function needsAuthorization(error: unknown) {
  return error instanceof UnauthorizedError
    || (error instanceof Error && ['InvalidGrantError', 'InvalidTokenError', 'InvalidClientError'].includes(error.constructor.name));
}

// 원본 주소와 그 페이지가 참조하는 표를 같은 공식 도구와 제한 시간으로 조회한다.
function fetchSource({ client, address }: { client: Client; address: string }) {
  return client.callTool({ name: 'notion-fetch', arguments: { id: address } }, undefined, { timeout: 12_000 });
}

// 응답이 요청한 소스와 일치할 때만 접근을 확인한다. 토큰 문제는 연결 전체를 처리하는 호출부에 전달한다.
export async function checkSourceAccess({ client, source }: { client: Client; source: Source }) {
  try {
    const toolResult = await fetchSource({ client, address: source.address });
    const details = toolResult.isError ? undefined : readSourceMetadata({ result: toolResult, source });
    source.state = toolResult.isError ? sourceFailureState(toolResult) : details ? 'readable' : 'error';
    source.title = details?.title;
    source.kind = details?.kind;
    // 보기 주소가 아니면 읽을 보기를 찾아 기억한다. 표 주소는 그 표의 첫 번째 보기, 페이지는 그 안 표의 첫 번째 보기.
    // 찾지 못하면 '확인했지만 보기 없음'으로 남겨 분석에서 빠진다. 조회 자체가 실패하면(권한·한도·시간 초과) 확인하지 않은 것으로 두고
    // 접근 상태가 실패 이유를 알린다.
    const needsView = source.state === 'readable' && !source.viewIdentifier;
    const previousSelection = new Set(source.selectedViews?.map(({ databaseIdentifier }) => databaseIdentifier));
    let view = needsView ? details?.defaultView : undefined;
    const choices: TableChoice[] = [];
    // 페이지 안 표는 본문 순서대로 다시 조회해 제목과 첫 번째 보기를 모은다(보기는 표 응답에만 있다).
    for (const table of needsView ? details?.embeddedTables ?? [] : []) {
      const tableResult = await fetchSource({ client, address: table });
      if (tableResult.isError) {
        source.state = sourceFailureState(tableResult);
        clearViews({ source });
        return;
      }
      const choice = readEmbeddedTable(tableResult);
      if (choice) choices.push(choice);
    }
    // 보기를 가진 표가 하나면 자동으로 고르고, 둘 이상이면 고를 후보로 두어 사용자가 고른 표만 읽는다.
    // 다시 확인해도 지난번에 고른 표가 후보에 남아 있으면 그 선택을 유지한다.
    if (choices.length === 1) view = choices[0].view;
    source.defaultView = view;
    source.tableChoices = choices.length > 1 ? choices : undefined;
    source.selectedViews = choices.length > 1
      ? choices.filter(({ view: choice }) => previousSelection.has(choice.databaseIdentifier)).map(({ view: choice }) => choice)
      : undefined;
    source.defaultViewChecked = needsView || undefined;
  } catch (error) {
    if (needsAuthorization(error)) throw error;
    source.state = sourceFailureState(error);
    clearViews({ source });
  }
}

// 확인하지 못한 주소는 찾아 둔 보기와 표 후보를 지워, 다음 확인에서 처음부터 찾게 한다.
function clearViews({ source, keepSelected = false }: { source: Source; keepSelected?: boolean }) {
  source.defaultView = undefined;
  source.defaultViewChecked = undefined;
  source.tableChoices = undefined;
  if (!keepSelected) source.selectedViews = undefined;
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
