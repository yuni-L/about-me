// 실제 OAuth 대신 연결 응답만 대체하고 검색·선택·등록·연결 해제의 앱 요청을 확인한다.
import { newContext, viewports } from './support/browser.mjs';

const searchResults = [
  { title: '가상 표', address: 'https://www.notion.so/' + 'a'.repeat(32) },
  { title: '또 다른 표', address: 'https://www.notion.so/' + 'b'.repeat(32) },
  { title: '기존 표', address: 'https://www.notion.so/' + 'c'.repeat(32) },
];
const toSource = ({ title, address }) => ({ identifier: address.slice(-1), title, kind: 'database', address, state: 'readable', isViewLink: false, readsDefaultView: true });

export async function runPickerSuite({ browser, report, server }) {
  const { origin } = server;
  for (const view of viewports) {
    const check = (name, ok, detail) => report.check({ view: view.name, name, ok, detail });
    const context = await newContext({ browser, origin, view });
    const requests = [];
    let summary = { connection: 'disconnected', sources: [], busy: false };
    await context.route('**/api/notion', async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: summary });
      const action = route.request().postDataJSON();
      requests.push(action);
      if (action.action === 'connect') summary = { connection: 'connected', sources: [toSource(searchResults[2])], busy: false };
      if (action.action === 'add') summary = { ...summary, sources: [...summary.sources, toSource(searchResults.find(({ address }) => address === action.address))] };
      if (action.action === 'disconnect') summary = { connection: 'disconnected', sources: [], busy: false };
      return route.fulfill({ json: action.action === 'search' ? { ...summary, searchResults: action.query === '독서' ? searchResults : [] } : summary });
    });
    try {
      const page = await context.newPage();
      await page.goto(origin + '/sources');
      const connect = page.getByRole('button', { name: 'Notion 연결하기', exact: true });
      await connect.waitFor();
      check('Notion 고르기 · 연결 전 주 버튼 하나, 주소 입력과 검색 미표시',
        await page.locator('main button').count() === 1 && await page.locator('main input').count() === 0);
      await connect.click();
      const results = page.getByRole('list', { name: 'Notion 검색 결과' });
      await results.waitFor();
      const connection = page.locator('main [data-status="connected"]');
      check('Notion 고르기 · 연결 표시와 기본 검색 1회', await connection.isVisible() && (await connection.innerText()).includes('Notion 연결됨')
        && JSON.stringify(requests) === JSON.stringify([{ action: 'connect', returnPath: '/sources' }, { action: 'search', query: '독서' }]), JSON.stringify(requests));
      const existing = results.getByRole('checkbox', { name: /기존 표/ });
      check('Notion 고르기 · 표 제목만 표시, 기존 항목은 추가됨', await existing.isDisabled() && await results.getByText('추가됨', { exact: true }).isVisible()
        && await results.getByText('페이지', { exact: true }).count() === 0 && await results.getByText('표', { exact: true }).count() === 0);
      const newTable = results.getByRole('checkbox', { name: /가상 표/ });
      const otherTable = results.getByRole('checkbox', { name: /또 다른 표/ });
      await newTable.check();
      await otherTable.check();
      await page.getByRole('button', { name: '선택한 2개 추가' }).click();
      await results.getByText('추가됨', { exact: true }).last().waitFor();
      await page.waitForFunction(() => document.querySelectorAll('[aria-label="Notion 검색 결과"] input:disabled:checked').length === 3);
      // 두 번째 추가 요청은 첫 요청이 끝난 뒤 보내므로, 요청이 모두 기록될 때까지 기다린다.
      for (let waited = 0; waited < 5000 && requests.filter(({ action }) => action === 'add').length < 2; waited += 100) await page.waitForTimeout(100);
      check('Notion 고르기 · 여러 건은 기존 추가 요청 순서대로 제출', JSON.stringify(requests.filter(({ action }) => action === 'add'))
        === JSON.stringify(searchResults.slice(0, 2).map(({ address }) => ({ action: 'add', address }))), JSON.stringify(requests));
      const direct = page.getByLabel('독서노트 주소', { exact: true });
      const collapsed = !(await direct.isVisible());
      await page.getByText('주소로 직접 추가', { exact: true }).click();
      check('Notion 고르기 · 직접 주소 입력 펼침과 가로 넘침 없음', collapsed && await direct.isVisible()
        && await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth));
      const search = page.getByRole('searchbox', { name: 'Notion 검색어' });
      await search.fill('결과 없는 검색');
      await search.press('Enter');
      await page.getByText('이 단어로 찾은 표가 없어요. 다른 단어로 검색하거나 주소로 직접 추가해 주세요.', { exact: true }).waitFor();
      check('Notion 고르기 · Enter 검색과 빈 결과', await results.count() === 0 && requests.at(-1).query === '결과 없는 검색');
      const disconnect = page.getByRole('button', { name: '연결 해제', exact: true });
      page.once('dialog', (dialog) => void dialog.dismiss());
      await disconnect.click();
      check('Notion 고르기 · 연결 해제 취소는 아무 요청도 보내지 않음', await disconnect.isVisible() && requests.at(-1).action === 'search');
      page.once('dialog', (dialog) => void dialog.accept());
      await disconnect.click();
      await connect.waitFor();
      check('Notion 고르기 · 연결 해제 후 검색 결과와 주소 입력 미표시', requests.at(-1).action === 'disconnect' && await search.count() === 0);

      // 승인 복귀 후 기본 검색과 연결 저장 경고가 동시에 남아야 한다.
      summary = { connection: 'connected', sources: [], busy: false };
      await page.goto(origin + '/sources?connection=connected&connection-storage=failed');
      await page.getByRole('list', { name: 'Notion 검색 결과' }).waitFor();
      check('Notion 고르기 · 자동 검색 뒤 연결 저장 경고 유지',
        (await page.locator('main').getByRole('alert').innerText()).includes('연결 설정을 파일에 보관하지 못했어요.'));
      await page.getByRole('button', { name: '검색', exact: true }).click();
      await page.getByRole('list', { name: 'Notion 검색 결과' }).waitFor();
      check('Notion 고르기 · 직접 검색 뒤 연결 저장 경고 닫힘', await page.locator('main').getByRole('alert').count() === 0);

    } finally { await context.close(); }
  }
}
