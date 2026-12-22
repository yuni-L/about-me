// 하위 경로(ABOUT_ME_BASE_PATH=/about-me)에 띄운 앱: 화면 링크·이동, 질문 요청, 연결 요약 조회가 모두 그 경로 아래로 간다.
import { askCount, mainText, newContext, openAsk, questionBox, viewports } from './support/browser.mjs';
import { homeSummary, textAnswer } from './support/fixtures.mjs';

export async function runBasePathSuite({ browser, report, server }) {
  const { origin, base, sessions } = server;
  for (const view of viewports) {
    const check = (name, ok, detail) => report.check({ view: view.name + ' ' + base, name, ok, detail });
    {
      // 홈: 링크가 하위 경로를 달고, 연결 요약도 하위 경로의 API에서 받는다
      const context = await newContext({ browser, origin, view });
      const requested = [];
      await context.route('**/api/notion', (route) => {
        requested.push(new URL(route.request().url()).pathname);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(homeSummary()) });
      });
      const page = await context.newPage();
      await page.goto(origin + base + '/');
      await page.waitForLoadState('networkidle');
      const links = await page.evaluate(() => [...document.querySelectorAll('a')].map((link) => link.getAttribute('href')).filter((href) => href?.startsWith('/')));
      check('[하위 경로 홈] 앱 안 링크가 모두 ' + base + ' 아래', links.length > 0 && links.every((href) => href === base || href.startsWith(base + '/')), JSON.stringify(links));
      check('[하위 경로 홈] 연결 요약을 ' + base + '/api/notion 에서 받음', requested.length > 0 && requested.every((path) => path === base + '/api/notion'), JSON.stringify(requested));
      await page.getByRole('link', { name: '독서노트 관리' }).first().click();
      await page.waitForURL(origin + base + '/sources');
      check('[하위 경로 이동] 독서노트 관리로 이동해도 ' + base + '/sources', new URL(page.url()).pathname === base + '/sources');
      const rootStatus = (await page.request.get(origin + '/sources')).status();
      check('[하위 경로] 접두어 없는 주소는 이 앱이 아님(404)', rootStatus === 404, String(rootStatus));
      await context.close();
    }
    {
      // 질문: 가상 세션으로 열고, 질문 요청이 하위 경로의 API로 간다
      const context = await newContext({ browser, origin, view, session: sessions.first });
      const page = await openAsk({ context, origin, base, plan: [{ delay: 30, event: { type: 'answer', answer: textAnswer('하위 경로') } }] });
      await questionBox(page).fill('하위 경로');
      await page.keyboard.press('Enter');
      await page.getByText('답변 하위 경로', { exact: true }).first().waitFor({ state: 'attached' });
      const urls = await page.evaluate(() => window.__asks.map(({ url }) => new URL(url, location.href).pathname));
      check('[하위 경로 질문] 질문이 ' + base + '/api/notion/ask 로 가고 답변이 기록에 남음',
        (await askCount(page)) === 1 && urls[0] === base + '/api/notion/ask' && (await mainText(page)).includes('답변 하위 경로') && new URL(page.url()).pathname === base + '/ask', JSON.stringify(urls));
      await context.close();
    }
  }
}
