// 예시 둘러보기: 진입 버튼, '/demo'(저장된 발견·근거 비교·다시 분석 재연, 서버 요청 0건),
// '/demo/ask'(미리 받은 질문 칩·자유 질문·남은 횟수·횟수 초과 안내, 실제 연결 API 미호출).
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
      if (path === '/sources') {
        await entry.click();
        await page.waitForURL(origin + '/demo');
        const steps = await sampleIntro(page);
        check('[독서노트 관리 → 예시] 버튼으로 들어오면 진입 과정을 재연', steps.order.join('>') === introOrder.join('>'), steps.order.join('>'));
      }
      await context.close();
    }
    await checkDemoIntro({ browser, origin, view, check });

    await checkDemoHome({ browser, origin, view, check });
    await checkDemoAsk({ browser, origin, view, check });
  }
}

// 재연 단계의 문구 순서(모두 실제 연결·확인·분석 화면의 문구).
const introOrder = ['연결 상태 확인 중', 'Notion 연결됨', '추가한 독서노트 주소 확인 중', '독서노트 주소 1개 모두 접근 확인', '독서노트 분석 시작하는 중',
  '목록 읽기', '본문 읽기', '발견 만드는 중'];

// 요약 바의 진행 문구를 짧은 간격으로 읽어 처음 나타난 순서대로 모은다. 발견이 나타나면 멈춘다.
async function sampleIntro(page, timeout = 12_000) {
  // 주소가 바뀐 직후에는 아직 이전 화면일 수 있어, 예시 띠가 그려진 뒤부터 읽는다.
  await page.getByRole('note').waitFor({ timeout: 5000 }).catch(() => undefined);
  const started = Date.now();
  const order = [];
  let finished = false;
  while (Date.now() - started < timeout) {
    const state = await page.evaluate(() => ({
      bar: document.querySelector('[class*=summaryBar]')?.innerText ?? '',
      results: document.querySelectorAll('[class*=interestList] > li').length,
      banner: Boolean(document.querySelector('[role=note]')),
    })).catch(() => ({ bar: '', results: 0, banner: false }));
    for (const text of introOrder) if (state.bar.includes(text) && !order.includes(text)) order.push(text);
    if (state.results > 0) { finished = true; break; }
    await page.waitForTimeout(60);
  }
  return { order, finished, elapsed: Date.now() - started };
}

// 버튼으로 들어올 때만 재연: 단계 순서·시간·고정 띠·서버 요청 0건, 직접 주소·새로고침은 결과 바로 표시, 움직임 줄이기는 짧게.
async function checkDemoIntro({ browser, origin, view, check }) {
  const openHome = async ({ reducedMotion } = {}) => {
    const context = await newContext({ browser, origin, view });
    await context.route('**/api/notion', (route) => route.fulfill({ json: disconnected }));
    const page = await context.newPage();
    if (reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(origin + '/');
    await page.waitForLoadState('networkidle');
    return { context, page };
  };
  {
    const { context, page } = await openHome();
    const requests = [];
    await page.getByRole('link', { name: '예시 독서노트로 둘러보기' }).click();
    await page.waitForURL(origin + '/demo');
    context.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(new URL(request.url()).pathname); });
    await page.getByRole('note').waitFor({ timeout: 5000 }).catch(() => undefined);
    const duringIntro = await page.evaluate(() => ({
      banner: document.querySelector('[role=note]')?.innerText ?? '',
      bannerControls: document.querySelectorAll('[role=note] a, [role=note] button').length,
      cancel: [...document.querySelectorAll('main button')].some((button) => button.innerText.trim() === '취소'),
    }));
    const steps = await sampleIntro(page);
    check('[예시 진입 재연] 연결 확인 → 연결됨 → 주소 확인 → 분석 시작 → 목록·본문·발견 순서', steps.order.join('>') === introOrder.join('>'), steps.order.join('>'));
    check('[예시 진입 재연] 8초 안에 발견 화면에 도착', steps.finished && steps.elapsed < 8500, steps.elapsed + 'ms');
    check('[예시 진입 재연] 재연 중 띠는 문구만 남기고 동작·건너뛰기를 숨김', duringIntro.banner.includes('예시 독서노트 분석 결과') && duringIntro.bannerControls === 0
      && !duringIntro.banner.includes('건너뛰기'), JSON.stringify(duringIntro));
    check('[예시 진입 재연] 재연 중 요약 바에 취소 버튼 없음', !duringIntro.cancel, JSON.stringify(duringIntro));
    check('[예시 진입 재연] 도착하면 띠에 질문하기·내 노션 연결하기가 나타남',
      await page.getByRole('note').getByRole('link', { name: '독서노트에 질문하기' }).count() === 1
      && await page.getByRole('note').getByRole('link', { name: '내 노션 연결하기' }).count() === 1);
    check('[예시 진입 재연] 서버 API 요청 0건', requests.length === 0, requests.join(', '));
    // 새로고침하면 재연하지 않고 결과를 바로 보여 준다.
    await page.reload();
    await page.waitForLoadState('networkidle');
    check('[예시 진입 재연] 새로고침하면 재연 없이 결과 바로 표시',
      await page.locator('[class*=interestList] > li').count() === 3 && !(await page.evaluate(() => document.body.innerText)).includes('연결 상태 확인 중'));
    await context.close();
  }
  {
    const { context, page } = await openHome({ reducedMotion: true });
    await page.getByRole('link', { name: '예시 독서노트로 둘러보기' }).click();
    await page.waitForURL(origin + '/demo');
    const steps = await sampleIntro(page);
    check('[예시 진입 재연] 움직임 줄이기면 단계 문구만 짧게(3.5초 안)', steps.finished && steps.elapsed < 3500 && steps.order.length >= 6, steps.elapsed + 'ms ' + steps.order.join('>'));
    await context.close();
  }
  {
    const context = await newContext({ browser, origin, view });
    const page = await context.newPage();
    await page.goto(origin + '/demo');
    await page.waitForLoadState('networkidle');
    const text = await page.evaluate(() => document.body.innerText);
    check('[예시 진입 재연] 주소로 직접 들어오면 재연 없이 결과 바로 표시', await page.locator('[class*=interestList] > li').count() === 3
      && !text.includes('연결 상태 확인 중'));
    await context.close();
  }
}

// 띠는 기존 높이(약 61px) 한 줄을 유지하고, 좁은 화면에서는 문구를 숨겨 두 동작을 한 줄에 둔다.
async function checkBannerRow({ page, view, check, screen }) {
  const original = page.viewportSize();
  for (const width of view.mobile ? [390, 320] : [1280, 1024]) {
    await page.setViewportSize({ width, height: original.height });
    await page.waitForTimeout(100);
    const row = await page.evaluate(() => {
      const banner = document.querySelector('[role=note]');
      const [action, link] = [...banner.querySelectorAll('a')].map((element) => element.getBoundingClientRect());
      const text = banner.querySelector('p').getBoundingClientRect();
      return { height: Math.round(banner.getBoundingClientRect().height), sameRow: Math.abs((action.top + action.bottom) / 2 - (link.top + link.bottom) / 2) < 3,
        textVisible: text.width > 2, inside: action.left >= 0 && link.right <= window.innerWidth };
    });
    check('[' + screen + ' 띠 ' + width + '] 높이 유지·두 동작 한 줄' + (width <= 520 ? '·문구 숨김' : '·문구 표시'),
      row.height <= 62 && row.sameRow && row.inside && row.textVisible === (width > 520), JSON.stringify(row));
  }
  await page.setViewportSize(original);
}

const apiRecorder = (context) => {
  const requests = [];
  context.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) requests.push(request.method() + ' ' + new URL(request.url()).pathname); });
  return requests;
};

async function checkDemoHome({ browser, origin, view, check }) {
  const context = await newContext({ browser, origin, view });
  const apiRequests = apiRecorder(context);
  try {
    const page = await context.newPage();
    await page.goto(origin + '/demo');
    await page.waitForLoadState('networkidle');
    const text = () => page.evaluate(() => document.body.innerText);

    // 고정 띠: 안내 문구, 주 버튼 질문하기(/demo/ask), 글자 링크 내 노션 연결하기. 스크롤해도 화면 맨 위에 남는다.
    const banner = page.getByRole('note');
    check('[예시 띠] 안내 문구, 독서노트에 질문하기(/demo/ask), 내 노션 연결하기(/sources)',
      (await banner.textContent()).includes('예시 독서노트 분석 결과')
      && await banner.getByRole('link', { name: '독서노트에 질문하기' }).getAttribute('href') === '/demo/ask'
      && await banner.getByRole('link', { name: '내 노션 연결하기' }).getAttribute('href') === '/sources');
    await checkBannerRow({ page, view, check, screen: '/demo' });
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(300);
    const bannerBox = await banner.boundingBox();
    check('[예시 띠] 스크롤해도 화면 위에 고정', Boolean(bannerBox && Math.abs(bannerBox.y) < 1), JSON.stringify(bannerBox));
    await page.evaluate(() => window.scrollTo(0, 0));

    // 저장된 발견: 관심사 막대 3개, 생각의 흐름 2개. 원문 링크·독서노트 관리는 없다.
    const interests = page.locator('[class*=interestList] > li');
    check('[예시 발견] 관심사 막대 3개와 생각의 흐름 2개', await interests.count() === 3 && await page.locator('article[class*=shift]').count() === 2);
    await interests.first().locator('summary').click();
    check('[예시 발견] 관심사를 펼치면 근거 기록이 보임', await interests.first().getByRole('list').first().locator('li').count() >= 2);
    check('[예시 홈] 원문 링크·독서노트 관리·이어 묻기가 없음',
      await page.locator('a[target=_blank]').count() === 0 && !(await text()).includes('원문 열기')
      && await page.getByRole('link', { name: '독서노트 관리' }).count() === 0 && await page.getByRole('link', { name: '이 발견에 이어 묻기' }).count() === 0);
    check('[예시 홈] 독서노트에 질문하기는 /demo/ask로', await page.locator('main').getByRole('link', { name: '독서노트에 질문하기' }).getAttribute('href') === '/demo/ask');

    // 근거 비교: 서버 대신 저장된 두 시점 노트를 카드 안에 표로 펼친다.
    const compare = page.getByRole('button', { name: '근거 기록 비교하기' });
    check('[예시 비교] 변화 발견마다 근거 비교 버튼', await compare.count() === 2);
    await compare.first().click();
    const table = page.locator('article[class*=shift] table').first();
    check('[예시 비교] 두 시점 열과 내 생각 행이 있는 비교표',
      await table.locator('thead th').count() === 3 && (await table.innerText()).includes('내 생각'));

    // 다시 분석 재연: 안내 한 줄, 실제와 같은 단계를 보여 준 뒤 저장된 발견으로 끝난다. 취소하면 발견은 그대로다.
    check('[예시 다시 분석] 버튼 근처에 미리 받은 결과 안내', (await text()).includes('예시에서는 미리 받은 분석 결과를 보여 드려요'));
    await page.getByRole('button', { name: /다시 분석/ }).click();
    const stages = new Set();
    const bar = page.locator('[class*=analysisStatus]');
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const status = await bar.innerText().catch(() => '');
      for (const stage of ['목록 읽기', '본문 읽기', '발견 만드는 중']) if (status.includes(stage)) stages.add(stage);
      if (status.includes('마지막 분석') && stages.size) break;
      await page.waitForTimeout(150);
    }
    check('[예시 다시 분석] 목록 읽기 → 본문 읽기 → 발견 만드는 중을 거쳐 저장된 발견으로 끝남',
      stages.size === 3 && (await bar.innerText()).includes('마지막 분석') && await interests.count() === 3, [...stages].join(','));
    await page.getByRole('button', { name: /다시 분석/ }).click();
    await page.getByRole('button', { name: '취소', exact: true }).click();
    check('[예시 다시 분석] 취소하면 취소 안내와 함께 발견 유지',
      (await text()).includes('분석을 취소했어요. 예시 발견은 그대로예요.') && await interests.count() === 3);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check('[예시 홈] 가로 넘침 없음', overflow <= 0, 'overflow ' + overflow);
    check('[예시 홈] 서버 API 요청 0건(연결 요약·분석·질문·비교)', apiRequests.length === 0, apiRequests.join(', '));
  } finally {
    await context.close();
  }
}

// 예시 질문 API를 브라우저에서 가짜 응답으로 대신한다(남은 횟수 헤더 포함).
function fakeDemoAsk({ context, remaining }) {
  const asks = [];
  context.route('**/api/demo/ask', (route) => {
    asks.push(route.request().postDataJSON());
    if (remaining.value <= 0) {
      return route.fulfill({ status: 429, headers: { 'x-about-me-demo-remaining': '0' },
        json: { message: '예시 질문 횟수를 다 썼어요. 내 노션을 연결하면 계속 물어볼 수 있어요', demoLimit: true } });
    }
    remaining.value -= 1;
    const answer = { format: 'text', insufficient: false, paragraphs: ['쉼을 지키는 쪽으로 생각이 모였어요.'], citations: [{ note: 'demo-note-20' }],
      notes: [{ id: 'demo-note-20', title: '번아웃 이후 — 오재경', date: '2025-12-14', address: '' }] };
    const events = [{ type: 'stage', stage: 'search' }, { type: 'selected', notes: [{ id: 'demo-note-20', title: '번아웃 이후 — 오재경', date: '2025-12-14' }] },
      { type: 'stage', stage: 'read' }, { type: 'progress', processed: 1, total: 1 }, { type: 'stage', stage: 'answer' },
      { type: 'format', format: 'text' }, { type: 'answer', answer, scope: 'demo' }];
    return route.fulfill({ status: 200, headers: { 'content-type': 'application/x-ndjson', 'x-about-me-demo-remaining': String(remaining.value) },
      body: events.map((event) => JSON.stringify(event)).join('\n') + '\n' });
  });
  return asks;
}

async function checkDemoAsk({ browser, origin, view, check }) {
  const context = await newContext({ browser, origin, view });
  const apiRequests = apiRecorder(context);
  const remaining = { value: 2 };
  const asks = fakeDemoAsk({ context, remaining });
  try {
    const page = await context.newPage();
    await page.goto(origin + '/demo/ask');
    await page.waitForLoadState('networkidle');
    const text = () => page.evaluate(() => document.body.innerText);
    const banner = page.getByRole('note');
    check('[예시 질문 띠] 질문하기 자리에 발견 보기(/demo)와 내 노션 연결하기',
      await banner.getByRole('link', { name: '발견 보기' }).getAttribute('href') === '/demo'
      && await banner.getByRole('link', { name: '독서노트에 질문하기' }).count() === 0
      && await banner.getByRole('link', { name: '내 노션 연결하기' }).getAttribute('href') === '/sources');
    await checkBannerRow({ page, view, check, screen: '/demo/ask' });
    check('[예시 질문] 고정 띠, 입력창, 질문 버튼, 남은 횟수 5/5',
      await page.getByRole('note').count() === 1 && await page.locator('textarea#ask-question').count() === 1
      && await page.getByRole('button', { name: '질문하기' }).count() === 1 && (await text()).includes('예시 자유 질문 남은 횟수 5/5'));

    // 미리 받은 질문 칩: 저장된 답을 기록 맨 위에 열고, 답변 제목을 띠 아래로 스크롤해 포커스를 옮긴다.
    const chips = page.locator('[class*=demoChips] button');
    check('[예시 질문] 미리 받은 질문 칩 3개', await chips.count() === 3);
    const revealed = () => page.evaluate(() => {
      const heading = document.querySelector('[class*=askHistoryList] > li:first-child h2');
      const bannerBottom = document.querySelector('[role=note]').getBoundingClientRect().bottom;
      const top = heading.getBoundingClientRect().top;
      const atEnd = Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight;
      return { title: heading.innerText, top, bannerBottom, atEnd, focused: document.activeElement === heading };
    });
    const atStart = ({ top, bannerBottom, atEnd, focused }) => focused && top >= bannerBottom - 1 && (top <= bannerBottom + 40 || atEnd);
    const formats = ['이 답변은 글로 보여 드려요', '이 답변은 비교표로 보여 드려요', '이 답변은 타임라인으로 보여 드려요'];
    for (let index = 0; index < 3; index++) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await chips.nth(index).click();
      await page.waitForTimeout(900);
      const state = await revealed();
      const latest = await page.locator('[class*=askHistoryList] > li').first().innerText();
      check('[예시 질문 칩 ' + (index + 1) + '] 저장된 답(' + ['글', '비교표', '타임라인'][index] + ')을 맨 위에 열고 제목으로 스크롤·포커스',
        atStart(state) && state.title === await chips.nth(index).innerText() && latest.includes(formats[index])
        && await chips.nth(index).getAttribute('aria-pressed') === 'true', JSON.stringify(state));
    }
    check('[예시 질문 칩] 답변에도 원문 링크가 없음', await page.locator('a[target=_blank]').count() === 0 && !(await text()).includes('원문 열기'));
    await chips.nth(2).click();
    await page.waitForTimeout(900);
    check('[예시 질문 칩] 같은 칩을 다시 누르면 기록을 늘리지 않고 다시 시작으로 맞춤',
      atStart(await revealed()) && await page.locator('[class*=askHistoryList] > li').count() === 3, JSON.stringify(await revealed()));
    await page.getByRole('button', { name: '↑ 다른 질문 고르기' }).click();
    await page.waitForTimeout(900);
    const back = await page.evaluate(() => {
      const row = document.querySelector('[class*=demoChips]');
      const buttons = [...row.querySelectorAll('button')];
      return { top: row.getBoundingClientRect().top, bannerBottom: document.querySelector('[role=note]').getBoundingClientRect().bottom,
        scrollY: window.scrollY, focusedIndex: buttons.indexOf(document.activeElement) };
    });
    check("[예시 질문 칩] '↑ 다른 질문 고르기'를 누르면 칩 줄로 스크롤하고 선택된 칩에 포커스",
      back.top >= back.bannerBottom - 1 && (back.top <= back.bannerBottom + 40 || back.scrollY === 0) && back.focusedIndex === 2, JSON.stringify(back));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => window.scrollTo(0, 0));
    await chips.nth(0).click();
    await page.waitForTimeout(60);
    check('[예시 질문 칩] 움직임 줄이기 설정이면 애니메이션 없이 바로 이동', atStart(await revealed()), JSON.stringify(await revealed()));
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    // 자유 질문: 예시 질문 API로 보내고 답을 기록에 쌓으며 남은 횟수를 서버 값으로 맞춘다.
    const input = page.locator('textarea#ask-question');
    await input.fill('요즘 쉼에 대해 어떻게 생각해?');
    await page.getByRole('button', { name: '질문하기' }).click();
    await page.getByText('쉼을 지키는 쪽으로 생각이 모였어요.').waitFor({ timeout: 8000 }).catch(() => undefined);
    check('[예시 자유 질문] 예시 질문 API로 보내 답을 기록 맨 위에 보여 줌',
      asks.length === 1 && asks[0].question === '요즘 쉼에 대해 어떻게 생각해?'
      && (await page.locator('[class*=askHistoryList] > li').first().innerText()).includes('쉼을 지키는 쪽으로 생각이 모였어요.'));
    check('[예시 자유 질문] 남은 횟수를 서버 값으로 표시', (await text()).includes('예시 자유 질문 남은 횟수 1/5'));
    await input.fill('두 번째 질문');
    await page.getByRole('button', { name: '질문하기' }).click();
    await page.getByText('예시 자유 질문 남은 횟수 0/5').waitFor({ timeout: 8000 }).catch(() => undefined);
    await input.fill('세 번째 질문');
    await page.getByRole('button', { name: '질문하기' }).click();
    const limitAlert = page.getByRole('alert').filter({ hasText: '예시 질문 횟수를 다 썼어요' });
    await limitAlert.waitFor({ timeout: 8000 }).catch(() => undefined);
    check('[예시 자유 질문] 횟수를 다 쓰면 안내와 내 노션 연결하기',
      await limitAlert.count() === 1 && await limitAlert.getByRole('link', { name: '내 노션 연결하기' }).getAttribute('href') === '/sources'
      && (await text()).includes('예시 자유 질문 남은 횟수 0/5'));
    check('[예시 질문] 실제 연결·질문 API(/api/notion)를 부르지 않음', apiRequests.every((request) => request.endsWith('/api/demo/ask')), apiRequests.join(', '));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check('[예시 질문] 가로 넘침 없음', overflow <= 0, 'overflow ' + overflow);
  } finally {
    await context.close();
  }
}
