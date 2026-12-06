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

test('이 기능 전에 확인한 표 주소는 분석 시작 때 첫 번째 보기를 다시 찾아 그 보기로 읽는다', async () => {
  const source = { ...tableSource(), kind: 'database' };
  const calls = [];
  const client = {
    listTools: async () => ({ tools: [{ name: 'notion-query-data-sources', inputSchema: { properties: { data: { type: 'object' } } } }] }),
    callTool: async ({ name, arguments: args }) => {
      calls.push(name);
      if (name === 'notion-fetch') {
        return toolText({ metadata: { type: 'database' }, title: '가상 표', url: 'https://www.notion.so/' + tableId,
          text: '<view url="{{view://' + secondViewId + '}}">{"name":"최근"}</view>' });
      }
      assert.equal(args.data.view_url, 'https://www.notion.so/' + tableId + '?v=' + secondViewId);
      return { structuredContent: { results: [], has_more: false } };
    },
  };
  const { sources } = await readNotionNotes({ client, sources: [source], signal: new AbortController().signal, status: { phase: 'list', listed: 0, processed: 0, total: 0 } });
  assert.deepEqual(calls, ['notion-fetch', 'notion-query-data-sources']);
  assert.deepEqual(source.defaultView, { identifier: secondViewId, name: '최근' });
  assert.deepEqual(sources[0].issues, []);
});

test('분석 시작 때도 보기를 찾지 못하면 기존처럼 탭 주소 필요로 빠진다', async () => {
  const source = { ...tableSource(), kind: 'database' };
  const client = {
    listTools: async () => ({ tools: [{ name: 'notion-query-data-sources', inputSchema: { properties: { data: { type: 'object' } } } }] }),
    callTool: async ({ name }) => {
      if (name === 'notion-fetch') return toolText({ metadata: { type: 'database' }, title: '가상 표', url: 'https://www.notion.so/' + tableId, text: '<database></database>' });
      throw new Error('보기가 없으면 목록 조회를 하지 않아야 한다');
    },
  };
  const { sources } = await readNotionNotes({ client, sources: [source], signal: new AbortController().signal, status: { phase: 'list', listed: 0, processed: 0, total: 0 } });
  assert.deepEqual(sources[0].issues, ['tab-required']);
});
