// 발견 홈('/')과 독서노트 관리('/sources'): 명칭, 요약 바 버튼, '생각의 흐름' 타임라인.
// 세션 없이 열고, 연결 요약(/api/notion)은 가상 응답으로 대신한다.
import { newContext, viewports } from './support/browser.mjs';
import { homeSummary } from './support/fixtures.mjs';
import { checkStickyAsk } from './support/sticky.mjs';

async function openWithSummary({ browser, origin, view, path, summary, now }) {
  const context = await newContext({ browser, origin, view });
  await context.route('**/api/notion', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary) }));
  const page = await context.newPage();
  if (now) await page.clock.setFixedTime(now);
  await page.goto(origin + path);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(300);
  return { context, page };
}

// 연결 요약 응답을 시간에 따라 바꾼다: 첫 응답은 switchAfter 밀리초 동안, 그 뒤로는 다음 응답(마지막 것은 반복).
// 개발 모드에서 첫 요청이 두 번 갈 수 있어 요청 횟수 대신 시간으로 나눈다.
async function openWithSequence({ browser, origin, view, path, summaries, switchAfter = 2000 }) {
  const context = await newContext({ browser, origin, view });
  const started = Date.now();
  await context.route('**/api/notion', (route) => {
    const summary = summaries[Math.min(Math.floor((Date.now() - started) / switchAfter), summaries.length - 1)];
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary) });
  });
  const page = await context.newPage();
  await page.goto(origin + path);
  await page.waitForLoadState('networkidle');
  return { context, page };
}

const cancelledMessage = '분석을 취소했어요. 독서노트 주소는 그대로예요.';
const withReading = (phase) => ({ ...homeSummary(), reading: { identifier: 'run-1', phase, listed: 1, processed: 0, total: 0 } });

export async function runHomeSuite({ browser, report, server }) {
  const { origin } = server;
  for (const view of viewports) {
    const check = (name, ok, detail) => report.check({ view: view.name, name, ok, detail });
    for (const path of ['/', '/sources']) {
      // 끝난 분석 문구: 처음 들어왔을 때 이미 끝나 있던 실행은 보여주지 않고, 이 화면에서 진행 중 → 취소를 본 경우에만 보여준다
      let opened = await openWithSequence({ browser, origin, view, path, summaries: [withReading('cancelled')] });
      await opened.page.waitForTimeout(400);
      check('[' + path + ' 끝난 분석] 다시 들어오면 지난 취소 문구를 보이지 않음', !(await opened.page.evaluate(() => document.body.innerText)).includes(cancelledMessage));
      await opened.context.close();
      opened = await openWithSequence({ browser, origin, view, path, summaries: [withReading('list'), withReading('cancelled')] });
      await opened.page.getByText(cancelledMessage).waitFor({ timeout: 8000 }).catch(() => undefined);
      check('[' + path + ' 끝난 분석] 이 화면에서 진행 중 → 취소를 보면 취소 문구를 한 번 보여줌', (await opened.page.evaluate(() => document.body.innerText)).includes(cancelledMessage));
      await opened.context.close();
    }
    {
      // 요약 바의 질문하기가 화면 밖으로 나가면 작은 고정 버튼으로 이어 준다.
      const sticky = await openWithSummary({ browser, origin, view, path: '/', summary: homeSummary() });
      await checkStickyAsk({ page: sticky.page, check, label: '[홈 고정 질문하기]', askPath: '/ask' });
      await sticky.context.close();
    }
    {
      const { context, page } = await openWithSummary({ browser, origin, view, path: '/', summary: homeSummary() });
      const text = await page.evaluate(() => document.body.innerText);
      const lastAnalysis = page.locator('[class*=lastAnalysis]');
      const expectedTime = /마지막 분석 \d{4}\.\d{2}\.\d{2} (오전|오후) \d{1,2}:\d{2} · 노트 3건/;
      check('[홈 마지막 분석] 상태 줄에 날짜·서울 시각·노트 수가 한 번 표시됨',
        await lastAnalysis.count() === 1 && expectedTime.test(await lastAnalysis.innerText()));
      check("[홈] '독서노트 관리' 링크, 화면에 '소스' 없음", (await page.getByRole('link', { name: '독서노트 관리' }).count()) === 1 && !text.includes('소스'), text.match(/.{0,10}소스.{0,10}/)?.[0]);

      // 화면 폭에 따라 상태와 조작이 정해진 행에 있고 서로 겹치지 않는지 확인한다.
      for (const width of [...new Set([view.viewport.width, view.mobile ? 300 : 1024])]) {
        await page.setViewportSize({ width, height: view.viewport.height });
        const layout = await page.evaluate(() => {
          const bar = document.querySelector('[class*=resultSummaryBar]');
          const measure = (element) => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, height: rect.height, width: rect.width,
              font: style.fontSize, border: style.borderTopWidth, background: style.backgroundColor, wrap: style.whiteSpace };
          };
          const [ask, again, manage] = [...bar.querySelectorAll('[class*=resultActions] a, [class*=resultActions] button')].map(measure);
          return { bar: measure(bar), status: measure(bar.querySelector('[class*=lastAnalysis]')), badge: measure(bar.querySelector('[class*=scopeBadge]')),
            ask, again, manage, overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth };
        });
        const { bar, status, badge, ask, again, manage, overflow } = layout;
        const separate = [ask, again, manage].every((control) => control.height >= 44 && control.wrap === 'nowrap')
          && ask.background !== 'rgba(0, 0, 0, 0)' && [again, manage].every((control) => control.font === '14px'
            && control.background === 'rgba(0, 0, 0, 0)' && control.border === '0px');
        const sameRow = (left, right) => Math.abs((left.y + left.height / 2) - (right.y + right.height / 2)) < 2;
        const positioned = view.mobile
          ? Math.max(status.bottom, badge.bottom) <= ask.y && Math.abs(ask.width - bar.width) < 2
            && ask.bottom <= again.y && sameRow(again, manage) && again.right <= manage.x
          : sameRow(ask, again) && sameRow(again, manage) && status.right <= badge.x && badge.right <= ask.x
            && ask.right <= again.x && again.right <= manage.x;
        check('[홈 ' + width + 'px] 주 버튼 1개, 텍스트 버튼 44px, 상태와 버튼 배치',
          separate && positioned && !overflow && (width === 300 || sameRow(status, badge)), JSON.stringify(layout));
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
      const summary = withReading('list');
      const { context, page } = await openWithSummary({ browser, origin, view, path: '/', summary });
      const status = page.locator('[class*=analysisStatus]');
      const cancel = status.getByRole('button', { name: '취소', exact: true });
      const requests = [];
      await context.route('**/api/notion', (route) => {
        if (route.request().method() === 'POST') {
          requests.push(route.request().postDataJSON());
          summary.reading.phase = 'cancelling';
        }
        return route.fulfill({ json: summary });
      });
      const size = await cancel.boundingBox();
      const showsProgress = (await status.innerText()).includes('목록 읽기 · 1건');
      await cancel.click();
      await status.getByRole('button', { name: '취소하는 중', exact: true }).waitFor();
      check('[홈 분석 중] 상태 줄에 진행과 취소, 마지막 분석과 다시 분석은 숨김',
        showsProgress && size.height >= 44 && await page.locator('[class*=lastAnalysis], [class*=scopeBadge]').count() === 0
        && await page.getByRole('button', { name: '다시 분석', exact: true }).count() === 0
        && JSON.stringify(requests) === JSON.stringify([{ action: 'cancel-reading', identifier: 'run-1' }]));
      await context.close();
    }
    const now = new Date('2026-12-08T00:30:00+09:00');
    const exactWeek = '2026-12-01T00:30:00+09:00';
    for (const { finishedAt, latestScope, expected, label } of [
      { finishedAt: '2026-12-01T01:30:00+09:00', label: '6일 23시간에는 배지 없음' },
      { finishedAt: exactWeek, expected: '분석한 지 7일', label: '정확히 7일에는 오래된 분석 배지' },
      { finishedAt: exactWeek, latestScope: { added: 2, removed: 1 }, expected: '새 주소 2개', label: '오래된 분석보다 새 주소 배지가 우선' },
      { finishedAt: exactWeek, latestScope: { added: 0, removed: 1 }, expected: '주소 변경', label: '오래된 분석보다 삭제 배지가 우선' },
    ]) {
      const summary = homeSummary();
      summary.latestReading.finishedAt = finishedAt;
      if (latestScope) summary.latestScope = { ...latestScope, removedSourceIdentifiers: [], analyzedSourceCount: 1 };
      const { context, page } = await openWithSummary({ browser, origin, view, path: '/', summary, now });
      const badges = await page.locator('[class*=scopeBadge]').allTextContents();
      check('[홈 분석 배지] ' + label,
        JSON.stringify(badges) === JSON.stringify(expected ? [expected] : [])
        && await page.getByRole('button', { name: '다시 분석', exact: true }).count() === 1, JSON.stringify(badges));
      await context.close();
    }
    {
      const summary = homeSummary();
      summary.sources.push({ ...summary.sources[0], identifier: 'denied', state: 'unavailable', title: undefined });
      // 앱이 읽을 보기를 찾은 주소와 노트를 찾지 못한 주소(종류와 상관없이 결과만 보여준다)
      summary.sources.push({ identifier: 'table', address: 'https://www.notion.so/' + 'e'.repeat(32), state: 'readable', isViewLink: false, kind: 'database',
        title: '가상 표', readsDefaultView: true, readingTables: ['독서 기록 표'] });
      summary.sources.push({ identifier: 'not-found', address: 'https://www.notion.so/' + 'f'.repeat(32), state: 'readable', isViewLink: false, kind: 'page',
        title: '노트 없는 주소', readingExclusion: 'page-list-unverified' });
      // 표가 여럿인 페이지: 고르기 전
      summary.sources.push({ identifier: 'choose', address: 'https://www.notion.so/' + '9'.repeat(32), state: 'readable', isViewLink: false, kind: 'page',
        title: '표가 여럿인 주소', readingExclusion: 'page-list-unverified',
        tableChoices: [{ title: '가상 표 하나', selected: false }, { title: '가상 표 둘', selected: false }, { title: '가상 표 셋', selected: false }] });
      const { context, page } = await openWithSummary({ browser, origin, view, path: '/sources', summary });
      const text = await page.evaluate(() => document.querySelector('main').innerText + document.querySelector('header').innerText);
      check("[/sources] 제목 '연결한 독서노트', 입력 라벨 '독서노트 주소', 화면에 '소스' 없음",
        (await page.locator('h1').textContent()) === '연결한 독서노트' && text.includes('독서노트 주소') && !text.includes('소스'), text.match(/.{0,12}소스.{0,12}/)?.[0]);
      const structureTerm = text.match(/.{0,12}(탭|일반 페이지|표 전체|분석 제외|데이터베이스|저장된 보기).{0,12}/)?.[0];
      check('[/sources] Notion 구조 용어(탭·일반 페이지·표 전체·분석 제외·데이터베이스) 없음', !structureTerm, structureTerm);
      const tableRows = await page.evaluate(() => [...document.querySelectorAll('li')].map((item) => item.innerText));
      check("[/sources 행 안내] 분석 전 '분석할 준비가 됐어요…'(읽는 표가 있으면 「표 제목」 · 앞에), 분석 후 '노트 N개를 읽을 수 있어요', 못 찾으면 상태 '노트를 찾지 못했어요'와 안내",
        tableRows.some((row) => row.includes('가상 표') && row.includes('「독서 기록 표」 · 분석할 준비가 됐어요. 분석하면 노트를 읽어요.'))
        && tableRows.some((row) => row.includes('독서 기록') && row.includes('노트 3개를 읽을 수 있어요'))
        && tableRows.some((row) => row.includes('노트 없는 주소') && row.includes('노트를 찾지 못했어요') && row.includes('이 주소에서 독서노트 목록을 찾지 못했어요. 노트가 모여 있는 표를 열고 그 주소를 넣어 주세요.')),
        JSON.stringify(tableRows).slice(0, 400));
      const chooseRow = page.locator('li', { hasText: '표가 여럿인 주소' });
      const chooseText = await chooseRow.innerText();
      check("[/sources 표 고르기] 고르기 전 '읽을 표를 골라 주세요'와 표 제목 목록, '노트를 찾지 못했어요' 아님",
        chooseText.includes('읽을 표를 골라 주세요') && ['가상 표 하나', '가상 표 둘', '가상 표 셋'].every((title) => chooseText.includes(title)) && !chooseText.includes('노트를 찾지 못했어요'), chooseText);
      const posted = [];
      await context.route('**/api/notion', (route) => {
        if (route.request().method() === 'POST') posted.push(route.request().postDataJSON());
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary) });
      });
      const saveButton = chooseRow.getByRole('button', { name: '이 표 읽기' });
      const disabledBefore = await saveButton.isDisabled();
      await chooseRow.getByLabel('가상 표 하나').check();
      await chooseRow.getByLabel('가상 표 셋').check();
      await saveButton.click();
      await page.waitForTimeout(300);
      const boxes = await chooseRow.locator('label').evaluateAll((labels) => labels.map((label) => Math.round(label.getBoundingClientRect().height)));
      check('[/sources 표 고르기] 여러 개 골라 저장하면 고른 순서대로 요청, 고르기 전 저장 버튼 잠김, 항목 44px 이상',
        disabledBefore && JSON.stringify(posted) === JSON.stringify([{ action: 'select-tables', identifier: 'choose', tables: [0, 2] }]) && boxes.every((height) => height >= 44),
        JSON.stringify({ posted, boxes }));
      await context.close();
    }
  }
}
