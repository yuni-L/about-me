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

// 실데이터 진단에서 본 본문 없는 페이지 응답의 구조(내용은 가상):
// <page><ancestor-path>(상위 경로 블록들)</ancestor-path><properties>JSON</properties><blank-page></blank-page></page> 뒤에 <sqlite-table>.
// 노트 내용은 표의 칸(속성)에만 있다. 칸 값 형식은 날짜 date:이름:start, 체크박스 __YES__, 여러 값은 JSON 배열 문자열.
const properties = {
  '이름': '가상 책', 'date:읽은 날:start': '2024-03-05', 'date:읽은 날:is_datetime': 0, '평점': 4, '쪽수': '320', '링크': 'https://example.com/book',
  '완독': '__YES__', '태그': '["가상 태그"]', '관련 노트': '["https://app.notion.com/p/' + 'f'.repeat(32) + '"]',
  '감상': '가상 감상 문장이에요. 두 번째 문장도 있어요.', '한 줄 평': '가상 한 줄 평',
};
const page = ({ id, body }) => ({ content: [{ type: 'text', text: JSON.stringify({
  metadata: { type: 'page' }, title: '가상 책', url: pageAddress(id) + '?pvs=4', path: 'x', cover: null, icon: null,
  text: '<page url="' + pageAddress(id) + '">\n<ancestor-path>\n<parent-data-source url="collection://' + 'e'.repeat(8) + '-1111-4111-8111-' + 'e'.repeat(12) + '" name="x"/>\n'
    + '<ancestor-2-database url="' + pageAddress(tableId) + '" title="x"/>\n</ancestor-path>\n<properties>\n' + JSON.stringify(properties) + '\n</properties>\n'
    + (body === undefined ? '<blank-page>\n</blank-page>' : '<content>\n' + body + '\n</content>') + '\n</page>\n<sqlite-table>\n<folder></folder>\n</sqlite-table>',
}) }] });

const expectedPropertyText = '이름: 가상 책\n감상: 가상 감상 문장이에요. 두 번째 문장도 있어요.\n한 줄 평: 가상 한 줄 평';

async function readTwo() {
  const client = {
    listTools: async () => ({ tools: [{ name: 'notion-query-data-sources', inputSchema: { properties: { data: { type: 'object' } } } }] }),
    callTool: async ({ name, arguments: args }) => {
      if (name === 'notion-query-data-sources') {
        return { structuredContent: { results: [{ id: blankId, url: pageAddress(blankId) }, { id: writtenId, url: pageAddress(writtenId) }], has_more: false } };
      }
      return args.id === blankId ? page({ id: blankId }) : page({ id: writtenId, body: '가상 본문 문단' });
    },
  };
  const source = { identifier: 'tab', address: 'https://www.notion.so/' + tableId + '?v=' + viewId, pageIdentifier: tableId, viewIdentifier: viewId, state: 'readable', kind: 'view' };
  const status = { phase: 'list', listed: 0, processed: 0, total: 0 };
  const result = await readNotionNotes({ client, sources: [source], signal: new AbortController().signal, status });
  return { ...result, status };
}

test('본문 없이 속성만 있는 페이지(<blank-page>)는 텍스트 칸을 이름: 값 줄로 본문을 만들고, 날짜·링크·체크박스·여러 값·숫자 칸은 뺀다', async () => {
  const { notes, sources, status } = await readTwo();
  const blank = notes.find(({ identifier }) => identifier === blankId);
  assert.equal(blank.body, expectedPropertyText);
  assert.equal(blank.date, '2024-03-05');
  assert.equal(blank.dateEvidence, 'property');
  assert.deepEqual(status.bodyReport.failures, {});
  assert.equal(status.bodyReport.formatFailures, undefined);
  assert.deepEqual(sources[0].issues, []);
});

test('본문이 있는 페이지는 텍스트 칸 줄을 본문 앞에 붙여, 칸에 적은 관점 문장도 인용 근거가 될 수 있다', async () => {
  const { notes } = await readTwo();
  const written = notes.find(({ identifier }) => identifier === writtenId);
  assert.equal(written.body, expectedPropertyText + '\n\n가상 본문 문단');
  assert.equal(written.date, '2024-03-05');
});

test('텍스트 칸도 본문도 없는 빈 페이지는 형식 오류가 아니라 빈 본문으로 센다', async () => {
  const client = {
    listTools: async () => ({ tools: [{ name: 'notion-query-data-sources', inputSchema: { properties: { data: { type: 'object' } } } }] }),
    callTool: async ({ name }) => name === 'notion-query-data-sources'
      ? { structuredContent: { results: [{ id: blankId, url: pageAddress(blankId) }], has_more: false } }
      : { content: [{ type: 'text', text: JSON.stringify({ metadata: { type: 'page' }, title: '가상', url: pageAddress(blankId),
        text: '<page url="' + pageAddress(blankId) + '">\n<properties>\n{"date:읽은 날:start":"2024-03-05"}\n</properties>\n<blank-page>\n</blank-page>\n</page>' }) }] },
  };
  const source = { identifier: 'tab', address: 'https://www.notion.so/' + tableId + '?v=' + viewId, pageIdentifier: tableId, viewIdentifier: viewId, state: 'readable', kind: 'view' };
  const status = { phase: 'list', listed: 0, processed: 0, total: 0 };
  const { notes, sources } = await readNotionNotes({ client, sources: [source], signal: new AbortController().signal, status });
  assert.equal(notes.length, 0);
  assert.deepEqual(status.bodyReport.failures, { empty: 1 });
  assert.equal(status.bodyReport.formatFailures, undefined);
  assert.deepEqual(sources[0].issues, []);
});
