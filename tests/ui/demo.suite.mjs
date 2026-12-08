// 예시 둘러보기('/demo'): 빈 홈·연결 전 독서노트 관리의 진입 버튼, 고정 안내 띠, 저장된 발견·비교·질문 칩,
// 그리고 화면에서 서버 API(연결 요약·분석·질문·비교)로 요청이 하나도 나가지 않는지 확인한다.
import { newContext, viewports } from './support/browser.mjs';

const disconnected = { connection: 'disconnected', sources: [], busy: false };

export async function runDemoSuite({ browser, report, server }) {
  const { origin } = server;
  for (const view of viewports) {
    const check = (name, ok, detail) => report.check({ view: view.name, name, ok, detail });

    // 진입: 연결 전 빈 홈과 독서노트 관리에 보조 버튼이 있고 /demo로 간다.
    for (const path of ['/', '/sources']) {
      const context = await newContext({ browser, origin, view });
      await context.route('**/api/notion', (route) => route.fulfill({ json: disconnected }));
      const page = await context.newPage();
      await page.goto(origin + path);
      await page.waitForLoadState('networkidle');
      const entry = page.getByRole('link', { name: '예시 독서노트로 둘러보기' });
      check('[' + path + ' 연결 전] 예시 둘러보기 보조 버튼이 /demo로 연결', await entry.count() === 1 && await entry.getAttribute('href') === '/demo');
      if (path === '/') {
        await entry.click();
        await page.waitForURL(origin + '/demo');
        check('[홈 → 예시] 버튼을 누르면 예시 화면이 열림', await page.getByRole('heading', { name: '독서노트에서 찾은 발견' }).count() === 1);
      }
      await context.close();
    }

    const context = await newContext({ browser, origin, view });
    const apiRequests = [];
    context.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.method() + ' ' + request.url()); });
    try {
      const page = await context.newPage();
      await page.goto(origin + '/demo');
      await page.waitForLoadState('networkidle');
      const text = () => page.evaluate(() => document.body.innerText);

      // 고정 띠: 문구와 연결 버튼, 스크롤해도 화면 맨 위에 남는다.
      const banner = page.getByRole('note');
      check('[예시 띠] 실제 분석 안내 문구와 내 노션 연결하기(/sources)',
        (await banner.innerText()).includes('예시 독서노트를 실제로 분석한 결과예요')
        && await banner.getByRole('link', { name: '내 노션 연결하기' }).getAttribute('href') === '/sources');
      await page.mouse.wheel(0, 1500);
      await page.waitForTimeout(300);
      const bannerBox = await banner.boundingBox();
      check('[예시 띠] 스크롤해도 화면 위에 고정', Boolean(bannerBox && Math.abs(bannerBox.y) < 1), JSON.stringify(bannerBox));
      await page.evaluate(() => window.scrollTo(0, 0));

      // 저장된 발견: 관심사 막대 3개, 생각의 흐름 2개. 원문 링크·자유 질문·다시 분석은 없다.
      const interests = page.locator('[class*=interestList] > li');
      check('[예시 발견] 관심사 막대 3개와 생각의 흐름 2개', await interests.count() === 3 && await page.locator('article[class*=shift]').count() === 2);
      await interests.first().locator('summary').click();
      check('[예시 발견] 관심사를 펼치면 근거 기록이 보임', await interests.first().getByRole('list').first().locator('li').count() >= 2);
      check('[예시] 원문 링크·자유 질문 입력·다시 분석이 없음',
        await page.locator('a[target=_blank]').count() === 0 && !(await text()).includes('원문 열기')
        && await page.locator('textarea, input[type=text]').count() === 0 && !(await text()).includes('다시 분석')
        && await page.getByRole('link', { name: '이 발견에 이어 묻기' }).count() === 0);

      // 근거 비교: 서버 대신 저장된 두 시점 노트를 카드 안에 표로 펼친다.
      const compare = page.getByRole('button', { name: '근거 기록 비교하기' });
      check('[예시 비교] 변화 발견마다 근거 비교 버튼', await compare.count() === 2);
      await compare.first().click();
      const table = page.locator('article[class*=shift] table').first();
      check('[예시 비교] 두 시점 열과 내 생각 행이 있는 비교표',
        await table.locator('thead th').count() === 3 && (await table.innerText()).includes('내 생각'));

      // 질문 칩: 미리 받은 답을 기존 렌더러로 글·비교표·타임라인 형식으로 보여준다.
      const chips = page.locator('[class*=demoChips] button');
      check('[예시 질문] 질문 칩 3개', await chips.count() === 3);
      const expected = [
        ['이 답변은 글로 보여 드려요', async (panel) => (await panel.locator('p').count()) >= 2],
        ['이 답변은 비교표로 보여 드려요', async (panel) => (await panel.locator('table').count()) === 1],
        ['이 답변은 타임라인으로 보여 드려요', async (panel) => (await panel.locator('[class*=timeline] > li').count()) >= 2],
      ];
      for (const [index, [label, shape]] of expected.entries()) {
        await chips.nth(index).click();
        const panel = page.locator('section[class*=answer]').last();
        check('[예시 질문 ' + (index + 1) + '] ' + label.replace('이 답변은 ', '').replace(' 보여 드려요', ''),
          await chips.nth(index).getAttribute('aria-pressed') === 'true' && (await panel.innerText()).includes(label) && await shape(panel));
      }
      check('[예시 질문] 답변에도 원문 링크가 없음', await page.locator('a[target=_blank]').count() === 0 && !(await text()).includes('원문 열기'));

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check('[예시] 가로 넘침 없음', overflow <= 0, 'overflow ' + overflow);
      check('[예시] 화면에서 서버 API 요청 0건(연결 요약·분석·질문·비교)', apiRequests.length === 0, apiRequests.join(', '));
    } finally {
      await context.close();
    }
  }
}
