// 예시 둘러보기 자유 질문(/api/demo/ask): 횟수 제한(브라우저·전체), 실패 시 환급·취소 시 유지,
// Notion을 부르지 않고 사용자 세션과 분리돼 있는지를 가상 Claude 응답으로 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NextRequest } from 'next/server.js';
import { POST } from '../app/api/demo/ask/route.ts';
import { demoBrowserLimit, demoClientLimit, demoCookie, demoDailyLimit, demoRemaining, refundDemoQuestion, resetDemoQuota, takeDemoQuestion } from '../app/notion/demo/demo-quota.ts';
import { createSession, getSession, notionSessionCookie } from '../app/notion/session.ts';

const origin = 'http://localhost:3000';
type Handler = (url: string, init?: RequestInit) => Promise<Response>;
let handler: Handler = async () => { throw new Error('no fetch fixture'); };
const requested: string[] = [];
// SDK가 처음 클라이언트를 만들 때 이 함수를 잡으므로, 테스트마다 handler만 바꾼다.
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  requested.push(url);
  return handler(url, init);
}) as typeof fetch;

function sse(text: string) {
  const events = [
    ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }],
    ['message_stop', { type: 'message_stop' }],
  ];
  return new Response(events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
}

// 노트 고르기 → 답변 두 번의 Claude 응답. 답변은 고른 첫 노트를 근거로 하는 글 형식이다.
const answering: Handler = async (_url, init) => {
  const body = JSON.parse(String(init?.body));
  const content = String(body.messages[0].content);
  if (content.includes('candidates')) return sse(JSON.stringify({ notes: ['c3', 'c10'] }));
  return sse(JSON.stringify({ answer: { type: 'text', insufficient: false, paragraphs: ['쉼을 지키려 해요.'], citations: [{ note: 'n1', quote: null }] } }));
};

const clientKey = '127.0.0.1';
const post = ({ cookie, signal }: { cookie?: string; signal?: AbortSignal } = {}) => POST(new NextRequest(origin + '/api/demo/ask', {
  method: 'POST', signal,
  headers: { host: 'localhost:3000', origin, 'content-type': 'application/json', 'x-forwarded-for': clientKey, ...(cookie ? { cookie } : {}) },
  body: JSON.stringify({ question: '일과 쉼에 대해 어떻게 생각해?' }),
}));
const browserCookie = (response: Response) => response.headers.get('set-cookie')?.split(';')[0];
const events = async (response: Response) => (await response.text()).trim().split('\n').map((line) => JSON.parse(line));

test('횟수: 브라우저마다 5번, 접속 주소마다 20번, 전체 하루 100번, 환급과 날짜 변경', () => {
  resetDemoQuota();
  const now = Date.parse('2026-12-09T03:00:00Z');
  const browser = (index: number) => index.toString(16).padStart(32, '0');
  const first = { browserId: 'a'.repeat(32), clientKey: '203.0.113.1' };
  for (let index = 0; index < demoBrowserLimit; index++) assert.equal(takeDemoQuestion(first, now).ok, true);
  assert.equal(takeDemoQuestion(first, now).ok, false);
  assert.equal(refundDemoQuestion(first, now), 1);
  // 쿠키를 매번 새로 만들어도 같은 접속 주소는 20번까지만 묻는다.
  resetDemoQuota();
  for (let index = 0; index < demoClientLimit; index++) assert.equal(takeDemoQuestion({ browserId: browser(index), clientKey: '203.0.113.9' }, now).ok, true);
  assert.equal(takeDemoQuestion({ browserId: browser(99), clientKey: '203.0.113.9' }, now).ok, false);
  // 서로 다른 접속 주소가 나눠 써도 전체는 하루 100번이다.
  resetDemoQuota();
  for (let index = 0; index < demoDailyLimit; index++) {
    assert.equal(takeDemoQuestion({ browserId: browser(index), clientKey: '198.51.100.' + Math.floor(index / demoClientLimit) }, now).ok, true);
  }
  assert.equal(demoRemaining({ browserId: 'f'.repeat(32), clientKey: '192.0.2.1' }, now), 0);
  assert.equal(takeDemoQuestion({ browserId: 'f'.repeat(32), clientKey: '192.0.2.1' }, now).ok, false);
  // 서울 날짜가 바뀌면 모든 횟수를 새로 센다.
  assert.equal(demoRemaining({ browserId: 'f'.repeat(32), clientKey: '192.0.2.1' }, now + 24 * 60 * 60 * 1000), demoBrowserLimit);
  resetDemoQuota();
});

test('예시 질문은 Notion 없이 예시 노트로 답하고, 사용자 세션을 읽거나 바꾸지 않는다', async () => {
  resetDemoQuota();
  handler = answering;
  requested.length = 0;
  // 실제 연결 세션 쿠키를 함께 보내도 예시 질문은 그 세션을 쓰지 않는다.
  const session = Object.assign(createSession(origin), { tokens: { access_token: 'fixture' } });
  const response = await post({ cookie: notionSessionCookie + '=' + session.identifier });
  assert.equal(response.status, 200);
  assert.match(browserCookie(response) ?? '', new RegExp('^' + demoCookie + '=[a-f0-9]{32}$'));
  assert.match(response.headers.get('set-cookie') ?? '', /HttpOnly; SameSite=Lax/);
  assert.equal(response.headers.get('x-about-me-demo-remaining'), String(demoBrowserLimit - 1));
  const received = await events(response);
  const answer = received.find((event) => event.type === 'answer');
  assert.equal(answer.answer.format, 'text');
  assert.equal(answer.scope, 'demo');
  assert.deepEqual(answer.answer.notes.map((note: { id: string }) => note.id), ['demo-note-03']);
  assert.ok(answer.answer.notes.every((note: { address: string }) => note.address === ''));
  assert.deepEqual(received.filter((event) => event.type === 'stage').map((event) => event.stage), ['search', 'read', 'answer']);
  assert.ok(requested.length === 2 && requested.every((url) => new URL(url).host === 'api.anthropic.com'), requested.join(', '));
  const stored = getSession({ identifier: session.identifier, origin });
  assert.ok(!stored?.busy && !stored?.latestReading);
});

test('쿠키 없이 반복해도 같은 접속 주소는 20번에서 막힌다', async () => {
  resetDemoQuota();
  handler = answering;
  for (let index = 0; index < demoClientLimit; index++) assert.equal((await post()).status, 200);
  assert.equal((await post()).status, 429);
  resetDemoQuota();
});

test('브라우저 횟수를 다 쓰면 429와 연결 안내, Claude 실패는 환급·취소는 차감 유지', async () => {
  resetDemoQuota();
  handler = answering;
  const first = await post();
  const cookie = browserCookie(first)!;
  await first.text();
  for (let index = 1; index < demoBrowserLimit; index++) await (await post({ cookie })).text();
  const limited = await post({ cookie });
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { message: '예시 질문 횟수를 다 썼어요. 내 노션을 연결하면 계속 물어볼 수 있어요', demoLimit: true });
  assert.equal(limited.headers.get('x-about-me-demo-remaining'), '0');

  // Claude가 요청을 거절하면 답하지 못했으므로 차감을 돌려준다.
  resetDemoQuota();
  handler = async () => Response.json({ type: 'error', error: { type: 'invalid_request_error', message: 'fixture' } }, { status: 400 });
  const failed = await post({ cookie });
  assert.equal(failed.headers.get('x-about-me-demo-remaining'), String(demoBrowserLimit - 1));
  const failure = (await events(failed)).at(-1);
  // 오류 이벤트에 돌려준 뒤의 남은 횟수를 실어 보낸다.
  assert.equal(failure.type, 'error');
  assert.equal(failure.remaining, demoBrowserLimit);
  assert.equal(demoRemaining({ browserId: cookie.split('=')[1], clientKey }), demoBrowserLimit);

  // 사용자가 취소하면 이미 시작한 질문의 차감은 유지한다.
  resetDemoQuota();
  const controller = new AbortController();
  handler = (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
  const cancelled = await post({ cookie, signal: controller.signal });
  const reading = cancelled.body!.getReader();
  await reading.read();
  controller.abort();
  await reading.cancel().catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(demoRemaining({ browserId: cookie.split('=')[1], clientKey }), demoBrowserLimit - 1);
  resetDemoQuota();
});
