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
const { requestViewCheck, summarizeSession } = require('../app/notion/session.ts');
const { checkSourceAccess } = require('../app/notion/notion-client.ts');
const { startReading } = require('../app/notion/reading-action.ts');
hooks.deregister();

// 가상 표 ID와 보기 ID. 실제 Notion 페이지가 아니다.
const tableId = 'a'.repeat(32);
const firstViewId = 'b'.repeat(32);
const secondViewId = 'c'.repeat(32);
const tableSource = () => ({ identifier: 'table', ...parseSource('https://app.notion.com/p/' + tableId), state: 'readable' });
const toolText = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

test('app.notion.com/p/ 형식의 표 주소도 보기 없는 표준 주소로 읽는다', () => {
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

test('구조화된 views 목록과 ?v= 주소도 읽고, 페이지 응답에서는 보기를 바로 찾지 않는다', () => {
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

test('연결 요약은 보기를 찾았는지만 보내고 보기 ID·이름은 보내지 않는다', () => {
  const source = { ...tableSource(), kind: 'database', defaultView: { identifier: firstViewId, name: '독서 기록' } };
  const [summary] = summarizeSession({ sources: [source], tokens: {} }).sources;
  assert.equal(summary.readsDefaultView, true);
  assert.equal(summary.readingExclusion, undefined);
  assert.equal(JSON.stringify(summary).includes(firstViewId), false);
  assert.equal(JSON.stringify(summary).includes('독서 기록'), false);
});

test('목록 읽기는 표 주소 대신 첫 번째 보기 주소로 기존 보기 방식 조회를 한다', async () => {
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
  assert.equal(blocked.message, '노트를 찾은 독서노트 주소를 먼저 추가해 주세요.');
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

test('보기를 확인하기 전에 접근만 확인된 주소는 다음 세션 조회 때 한 번 대기로 돌리고, 확인된 주소·보기 주소·노트를 내준 주소·진행 중 세션은 그대로 둔다', () => {
  const sources = [
    { ...tableSource(), kind: 'database' },
    { ...tableSource(), kind: 'page' },
    { ...tableSource(), kind: 'database', defaultViewChecked: true },
    { identifier: 'view', ...parseSource('https://www.notion.so/' + tableId + '?v=' + firstViewId), state: 'readable', kind: 'view' },
    { ...tableSource(), state: 'error' },
  ];
  requestViewCheck({ busy: false, sources });
  assert.deepEqual(sources.map(({ state }) => state), ['pending', 'pending', 'readable', 'readable', 'error']);
  const contributed = [{ ...tableSource(), kind: 'database' }];
  requestViewCheck({ busy: false, sources: contributed, latestReading: { notes: [{ sourceIdentifiers: ['table'] }] } });
  assert.equal(contributed[0].state, 'readable');
  const busy = [{ ...tableSource(), kind: 'database' }];
  requestViewCheck({ busy: true, sources: busy });
  assert.equal(busy[0].state, 'readable');
});

// 페이지 안 표: 공식 문서에 적힌 형식만 쓴다. 표 응답의 데이터 소스 주소(collection://ID)와 보기 주소(view://ID).
const innerTableId = 'e'.repeat(32);
const dataSourceId = '0'.repeat(8) + '-1111-4111-8111-' + '2'.repeat(12);
const pageText = (body) => toolText({ metadata: { type: 'page' }, title: '가상 페이지', url: 'https://www.notion.so/' + tableId, text: body });

test('페이지 안에 표가 있으면 그 표를 다시 조회해 첫 번째 보기로 읽고, 보기 주소는 그 표 ID로 만든다', async () => {
  const source = { ...tableSource(), state: 'pending' };
  const calls = [];
  const client = { callTool: async ({ arguments: args }) => {
    calls.push(args.id);
    return calls.length === 1
      ? pageText('가상 독서 기록 페이지\ncollection://' + dataSourceId + '\n')
      : toolText({ metadata: { type: 'database' }, title: '가상 표', url: 'https://www.notion.so/' + innerTableId, text: 'view://' + secondViewId });
  } };
  await checkSourceAccess({ client, source });
  assert.deepEqual(calls, [source.address, 'collection://' + dataSourceId]);
  assert.equal(source.state, 'readable');
  assert.equal(source.kind, 'page');
  assert.deepEqual(source.defaultView, { identifier: secondViewId, databaseIdentifier: innerTableId });
  assert.equal(sourceViewAddress(source), 'https://www.notion.so/' + innerTableId + '?v=' + secondViewId);
  const [summary] = summarizeSession({ sources: [source], tokens: {} }).sources;
  assert.equal(summary.readingExclusion, undefined);
});

test('표가 없는 페이지는 확인 표시만 남기고 노트를 찾지 못한 주소로 둔다', async () => {
  const source = { ...tableSource(), state: 'pending' };
  let calls = 0;
  await checkSourceAccess({ client: { callTool: async () => { calls += 1; return pageText('가상 메모 본문'); } }, source });
  assert.equal(calls, 1);
  assert.equal(source.defaultViewChecked, true);
  assert.equal(source.defaultView, undefined);
  assert.equal(readingExclusion({ ...source, isViewLink: false }), 'page-list-unverified');
});

test('페이지 안 표를 다시 조회하다 실패하면 노트 없음이 아니라 접근 실패로 두고 다음 확인에서 다시 찾는다', async () => {
  const source = { ...tableSource(), state: 'pending' };
  let calls = 0;
  const client = { callTool: async () => {
    calls += 1;
    return calls === 1 ? pageText('collection://' + dataSourceId) : { isError: true, content: [{ type: 'text', text: 'rate_limited' }] };
  } };
  await checkSourceAccess({ client, source });
  assert.equal(source.state, 'error');
  assert.equal(source.defaultViewChecked, undefined);
  assert.equal(source.defaultView, undefined);
});

test('보기 이름의 JSON 이스케이프를 풀고, 닫는 태그가 없는 마지막 <view> 블록도 읽는다', () => {
  const escaped = readSourceMetadata({ result: viewText('<view url="{{view://' + firstViewId + '}}">{"name":"독서 \\"기록\\" \\u2014 2025"}</view>'), source: tableSource() });
  assert.equal(escaped.defaultView.name, '독서 "기록" — 2025');
  const unclosed = readSourceMetadata({ result: viewText('<views>\n<view url="{{view://' + secondViewId + '}}">\n{"name":"마지막 탭"}'), source: tableSource() });
  assert.deepEqual(unclosed.defaultView, { identifier: secondViewId, name: '마지막 탭' });
});
