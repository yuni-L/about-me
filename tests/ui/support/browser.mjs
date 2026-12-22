// 브라우저 실행과 결과 기록, 질문 API 가짜 응답 등 스위트 공용 도우미.
import { chromium } from 'playwright-core';
import { notionSessionCookieName } from './names.mjs';

export const viewports = [
  { name: 'PC1280', viewport: { width: 1280, height: 900 }, mobile: false },
  { name: 'M390', viewport: { width: 390, height: 844 }, mobile: true },
];

// 설치된 Chrome을 쓴다(브라우저를 따로 내려받지 않는다).
export function launchBrowser() {
  return chromium.launch({ channel: 'chrome', headless: true });
}

export function createReport() {
  const failures = [];
  let total = 0;
  return {
    check({ view, name, ok, detail }) {
      total += 1;
      if (!ok) failures.push(view + ' ' + name);
      console.log((ok ? 'PASS ' : 'FAIL ') + view + ' ' + name + (!ok && detail ? ' — ' + detail : ''));
    },
    summary: () => ({ total, failures }),
  };
}

// 질문 API(/api/notion/ask)를 브라우저 안에서 가짜 응답으로 대신한다. 서버·Notion·모델로 요청이 나가지 않는다.
// window.__plan: 이벤트 배열(줄 단위 스트림) 또는 { status, json }(스트림 전 거절).
const askShim = `(() => {
  const original = window.fetch.bind(window);
  window.__asks = [];
  window.__plan = window.__plan || [];
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.endsWith('/api/notion/ask')) return original(input, init);
    window.__asks.push({ url, body: init?.body, headers: init?.headers });
    const plan = window.__plan;
    if (plan.status) return Promise.resolve(new Response(JSON.stringify(plan.json), { status: plan.status, headers: { 'content-type': 'application/json' } }));
    const encoder = new TextEncoder();
    return new Promise((resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) return reject(new DOMException('aborted', 'AbortError'));
      let index = 0;
      const stream = new ReadableStream({
        start(controller) { signal?.addEventListener('abort', () => { window.__aborted = true; try { controller.error(new DOMException('aborted', 'AbortError')); } catch {} }); },
        async pull(controller) {
          const step = plan[index++];
          if (!step) { controller.close(); return; }
          await new Promise((done) => setTimeout(done, step.delay));
          if (signal?.aborted) return;
          controller.enqueue(encoder.encode(JSON.stringify(step.event) + '\\n'));
        },
      });
      resolve(new Response(stream, { status: 200, headers: { 'content-type': 'application/x-ndjson' } }));
    });
  };
})();`;

// 화면 크기와 (있으면) 가상 세션 쿠키를 가진 새 브라우저 컨텍스트. 테스트 서버 밖으로 나가는 요청은 모두 막는다.
export async function newContext({ browser, origin, view, session }) {
  const context = await browser.newContext({ viewport: view.viewport, isMobile: view.mobile, hasTouch: view.mobile });
  await context.route('**/*', (route) => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  await context.addInitScript(askShim);
  if (session) await context.addCookies([{ name: notionSessionCookieName, value: session.cookie, url: origin }]);
  return context;
}

// 세션 쿠키만 바꾼다(다른 계정으로 다시 연결한 상황, 연결 해제 상황).
export async function useSession({ context, origin, session }) {
  await context.clearCookies();
  if (session) await context.addCookies([{ name: notionSessionCookieName, value: session.cookie, url: origin }]);
}

export async function openAsk({ context, origin, base = '', plan = [] }) {
  const page = await context.newPage();
  await page.addInitScript((value) => { window.__plan = value; }, plan);
  await page.goto(origin + base + '/ask');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(300);
  return page;
}

export const questionBox = (page) => page.getByRole('textbox', { name: '질문' });
export const mainText = (page) => page.evaluate(() => document.querySelector('main').innerText);
export const setPlan = (page, plan) => page.evaluate((value) => { window.__plan = value; }, plan);
export const askCount = (page) => page.evaluate(() => window.__asks.length);
