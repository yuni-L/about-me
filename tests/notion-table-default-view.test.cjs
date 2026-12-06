const assert = require('node:assert/strict');
const { registerHooks } = require('node:module');
const { test } = require('node:test');

// Next.js와 같은 확장자 없는 프로젝트 import를 Node 테스트에서도 해석한다.
const projectPrefix = new URL('../app/notion/', require('node:url').pathToFileURL(__filename)).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(projectPrefix) && specifier.startsWith('.') && !specifier.endsWith('.ts')) {
      return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
});
const { parseSource, readSourceMetadata, sourceViewAddress } = require('../app/notion/source.ts');
const { readingExclusion } = require('../app/notion/reading-contract.ts');
const { readNotionNotes } = require('../app/notion/reading-runtime.ts');
const { summarizeSession } = require('../app/notion/session.ts');
const { checkSourceAccess } = require('../app/notion/notion-client.ts');
const { startReading } = require('../app/notion/reading-action.ts');
const { loadConnections } = require('../app/notion/session-storage.ts');
hooks.deregister();

// 가상 표 ID와 보기 ID. 실제 Notion 페이지가 아니다.
const tableId = 'a'.repeat(32);
const firstViewId = 'b'.repeat(32);
const secondViewId = 'c'.repeat(32);
const tableSource = () => ({ identifier: 'table', ...parseSource('https://app.notion.com/p/' + tableId), state: 'readable' });
const toolText = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

test('app.notion.com/p/ 형식의 표 전체 주소도 보기 없는 표준 주소로 읽는다', () => {
  const source = tableSource();
  assert.equal(source.address, 'https://www.notion.so/' + tableId);
  assert.equal(source.viewIdentifier, undefined);
});

test('표 조회 응답 본문의 <view> 블록 순서대로 첫 번째 보기와 이름을 찾는다', () => {
  const text = '<database url="https://www.notion.so/' + tableId + '">\n<views>\n'
    + '<view url="{{view://' + firstViewId + '}}">\n{"name":"독서 기록","type":"table"}\n</view>\n'
    + '<view url="{{view://' + secondViewId + '}}">\n{"name":"보관함","type":"board"}\n</view>\n</views>\n</database>';
  const details = readSourceMetadata({ result: toolText({ metadata: { type: 'database' }, title: '가상 표', url: 'https://www.notion.so/' + tableId, text }), source: tableSource() });
  assert.deepEqual(details.defaultView, { identifier: firstViewId, name: '독서 기록' });
});

test('구조화된 views 목록과 ?v= 주소도 읽고, 일반 페이지에서는 보기를 찾지 않는다', () => {
  const source = tableSource();
  const structured = readSourceMetadata({ result: toolText({ metadata: { type: 'database' }, title: '가상 표', url: 'https://www.notion.so/' + tableId,
    views: [{ url: 'https://www.notion.so/' + tableId + '?v=' + secondViewId, name: '최근' }] }), source });
  assert.deepEqual(structured.defaultView, { identifier: secondViewId, name: '최근' });
  const page = readSourceMetadata({ result: toolText({ metadata: { type: 'page' }, title: '가상 페이지', url: 'https://www.notion.so/' + tableId,
    text: '<view url="{{view://' + firstViewId + '}}">' }), source });
  assert.equal(page.defaultView, undefined);
});

test('보기를 찾지 못한 표 주소는 기존처럼 분석에서 빠지고, 찾으면 분석에 들어간다', () => {
  const missing = readSourceMetadata({ result: toolText({ metadata: { type: 'database' }, title: '가상 표', url: 'https://www.notion.so/' + tableId, text: '<database></database>' }), source: tableSource() });
  assert.equal(missing.defaultView, undefined);
  assert.equal(readingExclusion({ kind: 'database', state: 'readable', isViewLink: false }), 'tab-required');
  assert.equal(readingExclusion({ kind: 'database', state: 'readable', isViewLink: false, readsDefaultView: true }), undefined);
  assert.equal(readingExclusion({ kind: 'database', state: 'unavailable', isViewLink: false, readsDefaultView: true }), 'access-unconfirmed');
});

test('연결 요약은 첫 번째 보기 이름을 행 안내용으로 보내고 원래 보기 ID는 보내지 않는다', () => {
  const source = { ...tableSource(), kind: 'database', defaultView: { identifier: firstViewId, name: '독서 기록' } };
  const [summary] = summarizeSession({ sources: [source], tokens: {} }).sources;
  assert.equal(summary.readsDefaultView, true);
  assert.equal(summary.defaultViewName, '독서 기록');
  assert.equal(summary.readingExclusion, undefined);
  assert.equal(JSON.stringify(summary).includes(firstViewId), false);
});

test('목록 읽기는 표 전체 주소 대신 첫 번째 보기 주소로 기존 보기 방식 조회를 한다', async () => {
  const source = { ...tableSource(), kind: 'database', defaultView: { identifier: firstViewId, name: '독서 기록' } };
  assert.equal(sourceViewAddress(source), 'https://www.notion.so/' + tableId + '?v=' + firstViewId);
  const queries = [];
  const client = {
    listTools: async () => ({ tools: [{ name: 'notion-query-data-sources', inputSchema: { properties: { data: { type: 'object' } } } }] }),
    callTool: async ({ name, arguments: args }) => {
      if (name === 'notion-query-data-sources') {
        queries.push(args.data);
        return { structuredContent: { results: [], has_more: false } };
      }
      throw new Error('목록이 비어 있어 본문 조회는 없어야 한다');
    },
  };
  const status = { phase: 'list', listed: 0, processed: 0, total: 0 };
  const { sources } = await readNotionNotes({ client, sources: [source], signal: new AbortController().signal, status });
  assert.equal(queries.length, 1);
  assert.equal(queries[0].mode, 'view');
  assert.equal(queries[0].view_url, 'https://www.notion.so/' + tableId + '?v=' + firstViewId);
  assert.deepEqual(sources[0].issues, []);
  assert.equal(sources[0].listComplete, true);
});


const viewText = (body) => toolText({ metadata: { type: 'database' }, title: '가상 표', url: 'https://www.notion.so/' + tableId, text: body });
const fakeClient = (respond) => ({ callTool: async () => respond() });

test('접근 확인에서 첫 번째 보기를 찾으면 바로 읽기 가능이고, 표 주소만 있어도 분석을 시작할 수 있다', async () => {
  const source = { ...tableSource(), state: 'pending' };
  await checkSourceAccess({ client: fakeClient(() => viewText('<view url="{{view://' + firstViewId + '}}">{"name":"독서 기록"}</view>')), source });
  assert.equal(source.state, 'readable');
  assert.deepEqual(source.defaultView, { identifier: firstViewId, name: '독서 기록' });
  assert.equal(source.defaultViewChecked, true);
  const [summary] = summarizeSession({ sources: [source], tokens: {} }).sources;
  assert.equal(summary.readingExclusion, undefined);
  // 게이트를 통과하면 그다음 검사(진행 중 작업)에서 멈추므로 실제 읽기는 시작되지 않는다.
  const started = startReading({ session: { tokens: {}, busy: true, sources: [source] }, generator: {} });
  assert.equal(started.message, '진행 중인 확인이 끝난 뒤 다시 시도해 주세요.');
  const blocked = startReading({ session: { tokens: {}, busy: true, sources: [{ ...source, defaultView: undefined }] }, generator: {} });
  assert.equal(blocked.message, '읽을 수 있는 Notion 탭 주소를 먼저 추가해 주세요.');
});

test('보기 조회가 권한·한도·시간 초과로 실패하면 탭 없음이 아니라 접근 미확인으로 두고, 이전 보기를 지운다', async () => {
  for (const [name, respond, state] of [
    ['권한 거절', () => ({ isError: true, content: [{ type: 'text', text: 'object_not_found' }] }), 'unavailable'],
    ['요청 한도', () => ({ isError: true, content: [{ type: 'text', text: 'rate_limited' }] }), 'error'],
    ['시간 초과', () => { throw new Error('Request timed out'); }, 'error'],
  ]) {
    const source = { ...tableSource(), defaultView: { identifier: firstViewId, name: '이전 탭' }, defaultViewChecked: true };
    await checkSourceAccess({ client: fakeClient(respond), source });
    assert.equal(source.state, state, name);
    assert.equal(source.defaultView, undefined, name);
    assert.equal(source.defaultViewChecked, undefined, name);
    assert.equal(readingExclusion({ ...source, isViewLink: false, readsDefaultView: Boolean(source.defaultView) }), 'access-unconfirmed', name);
  }
});

test('확인했지만 보기가 없는 표 주소는 확인 표시를 남기고, 저장 복원 때 다시 대기로 돌리지 않는다', async () => {
  const source = { ...tableSource(), state: 'pending' };
  await checkSourceAccess({ client: fakeClient(() => viewText('<database></database>')), source });
  assert.equal(source.state, 'readable');
  assert.equal(source.defaultView, undefined);
  assert.equal(source.defaultViewChecked, true);
  assert.equal(readingExclusion({ ...source, isViewLink: false }), 'tab-required');
});

test('보기 확인 전에 저장된 표 주소는 복원 때 대기로 돌려 첫 확인에서 보기를 찾고, 확인된 표·탭 주소는 그대로 둔다', () => {
  const { writeFileSync } = require('node:fs');
  const { join } = require('node:path');
  const sourceId = (digit) => digit.repeat(8) + '-1111-4111-8111-111111111111';
  const sources = [
    { identifier: sourceId('1'), address: 'https://www.notion.so/' + tableId, state: 'readable', kind: 'database' },
    { identifier: sourceId('2'), address: 'https://www.notion.so/' + tableId, state: 'readable', kind: 'database', defaultViewChecked: true },
    { identifier: sourceId('3'), address: 'https://www.notion.so/' + tableId + '?v=' + firstViewId, state: 'readable', kind: 'view' },
    { identifier: sourceId('4'), address: 'https://www.notion.so/' + tableId, state: 'readable', kind: 'page' },
  ];
  writeFileSync(join(process.env.ABOUT_ME_STATE_DIR, 'connections.json'), JSON.stringify({ version: 1, sessions: [{
    identifier: '99999999-1111-4999-8999-999999999999', callbackAddress: 'http://127.0.0.1:3000/api/notion/callback',
    expiresAt: Date.now() + 60_000, reconnect: false, sources,
  }] }), { mode: 0o600 });
  const [session] = loadConnections();
  assert.deepEqual(session.sources.map(({ state }) => state), ['pending', 'readable', 'readable', 'readable']);
});

test('보기 이름의 JSON 이스케이프를 풀고, 닫는 태그가 없는 마지막 <view> 블록도 읽는다', () => {
  const escaped = readSourceMetadata({ result: viewText('<view url="{{view://' + firstViewId + '}}">{"name":"독서 \\"기록\\" \\u2014 2025"}</view>'), source: tableSource() });
  assert.equal(escaped.defaultView.name, '독서 "기록" — 2025');
  const unclosed = readSourceMetadata({ result: viewText('<views>\n<view url="{{view://' + secondViewId + '}}">\n{"name":"마지막 탭"}'), source: tableSource() });
  assert.deepEqual(unclosed.defaultView, { identifier: secondViewId, name: '마지막 탭' });
});
