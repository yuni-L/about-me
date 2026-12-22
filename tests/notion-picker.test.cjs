const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { NextRequest } = require('next/server');
const { POST } = require('../app/api/notion/route.ts');
const { createSession, notionSessionCookie, persistCompletedReading, summarizeSession } = require('../app/notion/session.ts');
const { loadConnections } = require('../app/notion/session-storage.ts');

const origin = 'http://localhost:3000';
const address = (character) => 'https://www.notion.so/' + character.repeat(32);
const connected = () => Object.assign(createSession(origin), { tokens: { access_token: 'fixture-only', token_type: 'Bearer' } });
const post = ({ session, input, headers }) => POST(new NextRequest(origin + '/api/notion', {
  method: 'POST', headers: { host: 'localhost:3000', origin, 'content-type': 'application/json',
    ...(session ? { cookie: notionSessionCookie + '=' + session.identifier } : {}), ...headers }, body: JSON.stringify(input),
}));

test('검색 전에 같은 출처, 엄격한 입력, 승인 세션과 진행 중 작업을 확인한다', async () => {
  const session = connected();
  const search = { action: 'search', query: '독서' };
  assert.equal((await post({ session, input: search, headers: { origin: 'https://elsewhere.example' } })).status, 403);
  assert.equal((await post({ input: search })).status, 400);
  const staleConnection = { 'x-about-me-question-connection': 'previous-connection' };
  for (const input of [search, { action: 'add', address: address('a') }, { action: 'disconnect' }]) {
    assert.equal((await post({ session, input, headers: staleConnection })).status, 409);
  }
  for (const input of [{ ...search, tool: 'notion-create-pages' }, { ...search, query: ' ' }, { ...search, query: 'a'.repeat(101) }]) {
    assert.equal((await post({ session, input })).status, 400);
  }
  session.busy = true;
  assert.equal((await post({ session, input: search })).status, 409);
  session.busy = false;
  session.authorization = { expiresAt: Date.now() + 30_000 };
  assert.equal((await post({ session, input: search })).status, 409);
});

test('공식 검색 1회만 호출하고 페이지는 제외하고 표 제목과 주소만 반환한다', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { connect, callTool, close } = Client.prototype;
  const calls = [];
  const session = connected();
  Client.prototype.connect = async () => {};
  Client.prototype.close = async () => {};
  Client.prototype.callTool = async (called) => {
    calls.push(called);
    assert.equal(session.busy, true);
    assert.equal((await post({ session, input: { action: 'search', query: '다른 요청' } })).status, 409);
    return { content: [{ type: 'text', text: JSON.stringify({ results: [
      { type: 'page', url: address('b'), title: '가상 페이지', text: '보내지 않을 내용' },
      { type: 'database', url: address('a').replace('https:', 'http:'), title: '가상 표', id: '별도 식별자' },
      { type: 'database', url: address('a'), title: '중복' },
      { type: 'data_source', url: 'collection://' + 'd'.repeat(32), database_url: address('e'), title: '표 주소가 있는 데이터 소스' },
      { type: 'data_source', url: 'collection://' + 'f'.repeat(32), title: '표 주소가 없는 데이터 소스' },
      { type: 'page', url: 'https://elsewhere.example/' + 'c'.repeat(32), title: '범위 밖' },
    ] }) }] };
  };
  try {
    const response = await post({ session, input: { action: 'search', query: ' 독서 ' } });
    assert.equal(response.status, 200);
    assert.deepEqual(calls, [{ name: 'notion-search', arguments: { query: '독서', page_size: 20 } }]);
    assert.deepEqual((await response.json()).searchResults, [
      { title: '가상 표', address: address('a') },
      { title: '표 주소가 있는 데이터 소스', address: address('e') },
    ]);
    assert.equal(session.busy,false);
  } finally {
    Object.assign(Client.prototype, { connect, callTool, close });
  }
});

test('연결 해제는 저장된 토큰과 브라우저의 이전 결과 접근을 끝내고 다른 세션은 유지한다', async () => {
  const session = connected();
  const other = connected();
  const revision = session.credentialRevision;
  const latest = { finishedAt: new Date().toISOString(), listed: 0, partial: false, notes: [], sources: [] };
  persistCompletedReading({ session, latest });
  persistCompletedReading({ session: other, latest });
  const savedReadings = () => JSON.parse(readFileSync(join(process.env.ABOUT_ME_STATE_DIR, 'last-reading.json'), 'utf8')).sessions;
  assert.ok(savedReadings().some(({ sessionIdentifier }) => sessionIdentifier === session.identifier));
  assert.equal((await post({ session, input: { action: 'disconnect' } })).status, 409);
  const headers = { 'x-about-me-question-connection': summarizeSession(session).questionStorage.identity };
  const response = await post({ session, input: { action: 'disconnect' }, headers });
  assert.equal(response.status, 200);
  const summary = await response.json();
  assert.equal(summary.connection, 'disconnected');
  assert.equal(summary.questionStorage, null);
  assert.notEqual(session.credentialRevision, revision);
  assert.equal(loadConnections().find((item) => item.identifier === session.identifier)?.tokens, undefined);
  assert.equal(loadConnections().find((item) => item.identifier === other.identifier)?.tokens?.access_token, 'fixture-only');
  assert.equal(savedReadings().some(({ sessionIdentifier }) => sessionIdentifier === session.identifier), false);
  assert.ok(savedReadings().some(({ sessionIdentifier }) => sessionIdentifier === other.identifier));
});
