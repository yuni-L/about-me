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
const { readNotionNotes } = require('../app/notion/reading-runtime.ts');
hooks.deregister();

// 가상 표·노트 ID. 실제 Notion 페이지가 아니다.
const tableId = 'a'.repeat(32);
const viewId = 'b'.repeat(32);
const blankId = 'c'.repeat(32);
const writtenId = 'd'.repeat(32);
const pageAddress = (id) => 'https://app.notion.com/p/' + id;

// 실데이터 진단에서 본 본문 없는 페이지 응답의 구조(내용 없음):
// <page><ancestor-path>(상위 경로 블록들)</ancestor-path><properties>…</properties><blank-page></blank-page></page> 뒤에 <sqlite-table>.
const blankPage = (id) => ({ content: [{ type: 'text', text: JSON.stringify({
  metadata: { type: 'page' }, title: '가상 노트', url: pageAddress(id) + '?pvs=4', path: 'x', cover: null, icon: null,
  text: '<page url="' + pageAddress(id) + '">\n<ancestor-path>\n<parent-data-source url="collection://' + 'e'.repeat(8) + '-1111-4111-8111-' + 'e'.repeat(12) + '" name="x"/>\n'
    + '<ancestor-2-database url="' + pageAddress(tableId) + '" title="x"/>\n</ancestor-path>\n<properties>\n{}\n</properties>\n<blank-page>\n</blank-page>\n</page>\n<sqlite-table>\n<folder></folder>\n</sqlite-table>',
}) }] });
const writtenPage = (id) => ({ content: [{ type: 'text', text: JSON.stringify({
  metadata: { type: 'page' }, title: '가상 노트', url: pageAddress(id),
  text: '<page url="' + pageAddress(id) + '">\n<properties>\n{}\n</properties>\n<content>\n가상 감상 문장\n</content>\n</page>',
}) }] });

test('본문 블록 없이 속성만 있는 페이지(<blank-page>)는 형식 오류가 아니라 빈 본문으로 세고, 부분 분석 사유를 만들지 않는다', async () => {
  const client = {
    listTools: async () => ({ tools: [{ name: 'notion-query-data-sources', inputSchema: { properties: { data: { type: 'object' } } } }] }),
    callTool: async ({ name, arguments: args }) => {
      if (name === 'notion-query-data-sources') {
        return { structuredContent: { results: [{ id: blankId, url: pageAddress(blankId) }, { id: writtenId, url: pageAddress(writtenId) }], has_more: false } };
      }
      return args.id === blankId ? blankPage(blankId) : writtenPage(writtenId);
    },
  };
  const source = { identifier: 'tab', address: 'https://www.notion.so/' + tableId + '?v=' + viewId, pageIdentifier: tableId, viewIdentifier: viewId, state: 'readable', kind: 'view' };
  const status = { phase: 'list', listed: 0, processed: 0, total: 0 };
  const { notes, sources } = await readNotionNotes({ client, sources: [source], signal: new AbortController().signal, status });
  assert.deepEqual(notes.map(({ identifier }) => identifier), [writtenId]);
  assert.deepEqual(status.bodyReport.failures, { empty: 1 });
  assert.equal(status.bodyReport.formatFailures, undefined);
  assert.deepEqual(sources[0].issues, []);
});
