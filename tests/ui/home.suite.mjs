// 발견 홈('/')과 독서노트 관리('/sources'): 명칭, 요약 바 버튼, '생각의 흐름' 타임라인.
// 세션 없이 열고, 연결 요약(/api/notion)은 가상 응답으로 대신한다.
import { newContext, viewports } from './support/browser.mjs';
import { homeSummary } from './support/fixtures.mjs';

async function openWithSummary({ browser, origin, view, path, summary }) {
  const context = await newContext({ browser, origin, view });
  await context.route('**/api/notion', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary) }));
  const page = await context.newPage();
  await page.goto(origin + path);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(300);
  return { context, page };
}

export async function runHomeSuite({ browser, report, server }) {
  const { origin } = server;
  for (const view of viewports) {
    const check = (name, ok, detail) => report.check({ view: view.name, name, ok, detail });
    {
      const { context, page } = await openWithSummary({ browser, origin, view, path: '/', summary: homeSummary() });
      const text = await page.evaluate(() => document.body.innerText);
      check("[홈] '독서노트 관리' 링크, 화면에 '소스' 없음", (await page.getByRole('link', { name: '독서노트 관리' }).count()) === 1 && !text.includes('소스'), text.match(/.{0,10}소스.{0,10}/)?.[0]);

      // 요약 바 버튼: 300~1280px 어디서나 글자 한 줄, 가운데, 44px 이상, 가로 넘침 없음
      for (const width of [...new Set([view.viewport.width, view.mobile ? 300 : 1024])]) {
        await page.setViewportSize({ width, height: view.viewport.height });
        const buttons = await page.evaluate(() => [...document.querySelectorAll('[class*=summaryActions] > *')].map((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return { lines: new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size,
            height: Math.round(element.getBoundingClientRect().height), align: getComputedStyle(element).textAlign };
        }));
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
        check('[홈 ' + width + 'px] 요약 바 버튼 한 줄·가운데·44px 이상·넘침 없음',
          buttons.length >= 2 && buttons.every((button) => button.lines === 1 && button.height >= 44 && button.align === 'center') && !overflow, JSON.stringify(buttons));
      }
      await page.setViewportSize(view.viewport);

      // 생각의 흐름: 목록의 ::before 선 한 줄 위에 표식 3개(PC 가로, 모바일 세로), 항목·목록 테두리 없음
      const geometry = await page.evaluate(() => {
        const list = document.querySelector('article ol');
        const before = getComputedStyle(list, '::before');
        const box = list.getBoundingClientRect();
        const line = { top: box.top + parseFloat(before.top), left: box.left + parseFloat(before.left), width: parseFloat(before.width), height: parseFloat(before.height) };
        const marks = [...list.querySelectorAll('[class*=timelineMark]')].map((mark) => {
          const rect = mark.getBoundingClientRect();
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, shadow: getComputedStyle(mark).boxShadow };
        });
        const borders = [...list.querySelectorAll('li')].map((item) => getComputedStyle(item).borderTopWidth).concat(getComputedStyle(list).borderLeftWidth);
        return { line, marks, borders };
      });
      const horizontal = geometry.line.width > geometry.line.height;
      const onLine = geometry.marks.every((mark) => horizontal
        ? Math.abs(mark.y - (geometry.line.top + geometry.line.height / 2)) <= 1.5 && mark.x >= geometry.line.left - 1 && mark.x <= geometry.line.left + geometry.line.width + 1
        : Math.abs(mark.x - (geometry.line.left + geometry.line.width / 2)) <= 1.5 && mark.y >= geometry.line.top - 1 && mark.y <= geometry.line.top + geometry.line.height + 1);
      check('[생각의 흐름] ' + (view.mobile ? '세로' : '가로') + ' 선 한 줄 위 표식 3개·그림자와 테두리 없음',
        horizontal === !view.mobile && geometry.marks.length === 3 && onLine && geometry.marks.every((mark) => mark.shadow === 'none') && geometry.borders.every((width) => width === '0px'),
        JSON.stringify(geometry).slice(0, 240));
      await context.close();
    }
    {
      const summary = homeSummary();
      summary.sources.push({ ...summary.sources[0], identifier: 'denied', state: 'unavailable', title: undefined });
      const { context, page } = await openWithSummary({ browser, origin, view, path: '/sources', summary });
      const text = await page.evaluate(() => document.querySelector('main').innerText + document.querySelector('header').innerText);
      check("[/sources] 제목 '연결한 독서노트', 입력 라벨 '독서노트 주소', 화면에 '소스' 없음",
        (await page.locator('h1').textContent()) === '연결한 독서노트' && text.includes('독서노트 주소') && !text.includes('소스'), text.match(/.{0,12}소스.{0,12}/)?.[0]);
      await context.close();
    }
  }
}
