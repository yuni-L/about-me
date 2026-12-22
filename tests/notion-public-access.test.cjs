const assert = require('node:assert/strict');
const { registerHooks } = require('node:module');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');

// 프로젝트의 확장자 없는 import와 next/server를 Node 테스트에서도 해석한다.
const root = pathToFileURL(require('node:path').join(__dirname, '..') + '/').href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(root) && !context.parentURL.includes('/node_modules/')) {
      if (specifier === 'next/server') return nextResolve('next/server.js', context);
      if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
});
const { appOrigin, createAccessToken, isLoopbackRequest, publicOrigin, safeReturnPath, verifyAccessToken } = require('../app/notion/public-access.ts');
const { proxy } = require('../proxy.ts');
const { NextRequest } = require('next/server.js');
hooks.deregister();

// 가상 공개 주소와 비밀번호. 실제 값이 아니다.
const publicAddress = 'https://virtual-name.ngrok-free.app';
const virtualPassword = 'virtual-test-password';
const withEnvironment = async (values, run) => {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  for (const [key, value] of Object.entries(values)) if (value === undefined) delete process.env[key];
  try { return await run(); } finally {
    for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
};
// Next가 프록시에 넘기는 모양: 전달 헤더가 없으면 Host로 채운다(로컬 요청은 x-forwarded-for 127.0.0.1).
const headers = (values) => new Headers(values);
const local = headers({ host: '127.0.0.1:3000', 'x-forwarded-host': '127.0.0.1:3000', 'x-forwarded-for': '127.0.0.1', 'x-forwarded-proto': 'http' });
const tunneled = headers({ host: 'virtual-name.ngrok-free.app', 'x-forwarded-host': 'virtual-name.ngrok-free.app', 'x-forwarded-for': '203.0.113.7', 'x-forwarded-proto': 'https' });
const tunneledRewritten = headers({ host: 'localhost:3000', 'x-forwarded-host': 'virtual-name.ngrok-free.app', 'x-forwarded-for': '203.0.113.7', 'x-forwarded-proto': 'https' });

test('공개 출처는 https 출처 형태만 받는다', () => withEnvironment({}, async () => {
  for (const [value, expected] of [[publicAddress, publicAddress], [publicAddress + '/', publicAddress], ['http://virtual-name.ngrok-free.app', undefined],
    [publicAddress + '/path', undefined], [publicAddress + '?q=1', undefined], ['not a url', undefined], [undefined, undefined]]) {
    await withEnvironment({ ABOUT_ME_PUBLIC_ORIGIN: value }, async () => assert.equal(publicOrigin(), expected, String(value)));
  }
}));

test('설정한 공개 주소와 정확히 같은 Host나 전달 Host만 공개 출처로 인정하고, 다른 주소는 거부한다', () => withEnvironment({ ABOUT_ME_PUBLIC_ORIGIN: publicAddress }, async () => {
  assert.equal(appOrigin({ headers: local }), 'http://127.0.0.1:3000');
  assert.equal(appOrigin({ headers: tunneled }), publicAddress);
  assert.equal(appOrigin({ headers: tunneledRewritten }), publicAddress);
  assert.equal(appOrigin({ headers: headers({ host: 'other.ngrok-free.app', 'x-forwarded-for': '203.0.113.7' }) }), undefined);
  assert.equal(appOrigin({ headers: headers({ host: 'virtual-name.ngrok-free.app.evil.example', 'x-forwarded-for': '203.0.113.7' }) }), undefined);
  // 터널이 Host를 localhost로 바꿔도 실제 접속 IP가 붙어 있으면 루프백으로 보지 않는다.
  assert.equal(isLoopbackRequest(tunneledRewritten), false);
  assert.equal(isLoopbackRequest(headers({ host: 'localhost:3000', 'x-forwarded-host': 'localhost:3000', 'x-forwarded-for': '127.0.0.1, 203.0.113.7' })), false);
  assert.equal(isLoopbackRequest(local), true);
}));

test('공개 주소를 설정하지 않으면 전달 헤더가 있어도 공개 출처를 만들지 않는다', () => withEnvironment({ ABOUT_ME_PUBLIC_ORIGIN: undefined }, async () => {
  assert.equal(appOrigin({ headers: tunneled }), undefined);
  assert.equal(appOrigin({ headers: local }), 'http://127.0.0.1:3000');
}));

const request = (path, init = {}, requestHeaders = tunneled) => new NextRequest('http://127.0.0.1:3000' + path, { ...init, headers: new Headers([...requestHeaders.entries(), ...Object.entries(init.headers ?? {})]) });

test('비밀번호가 설정되면 공개 접속의 화면은 비밀번호 화면, API는 401이고, 이 컴퓨터에서 연 요청은 면제한다', () => withEnvironment({ ABOUT_ME_PUBLIC_ORIGIN: publicAddress, ABOUT_ME_ACCESS_PASSWORD: virtualPassword }, async () => {
  const page = await proxy(request('/ask?x=1'));
  assert.equal(page.status, 401);
  const html = await page.text();
  assert.match(html, /접속 비밀번호/);
  assert.match(html, /name="next" value="\/ask\?x=1"/);
  const api = await proxy(request('/api/notion'));
  assert.equal(api.status, 401);
  assert.equal((await api.json()).message.includes('비밀번호'), true);
  const loopback = await proxy(request('/ask', {}, local));
  assert.equal(loopback.headers.get('x-middleware-next'), '1');
}));

test('비밀번호가 없으면 공개 접속도 막지 않는다', () => withEnvironment({ ABOUT_ME_PUBLIC_ORIGIN: publicAddress, ABOUT_ME_ACCESS_PASSWORD: undefined }, async () => {
  assert.equal((await proxy(request('/'))).headers.get('x-middleware-next'), '1');
}));

const submit = (password, next = '/sources') => request('/__access', { method: 'POST', body: new URLSearchParams({ password, next }), headers: { 'content-type': 'application/x-www-form-urlencoded' } });

test('틀린 비밀번호는 같은 화면에 다시 알리고, 맞으면 서명된 쿠키(HttpOnly·Secure·SameSite=Lax)와 함께 원래 경로로 돌려보낸다', () => withEnvironment({ ABOUT_ME_PUBLIC_ORIGIN: publicAddress, ABOUT_ME_ACCESS_PASSWORD: virtualPassword }, async () => {
  const wrong = await proxy(submit('wrong'));
  assert.equal(wrong.status, 401);
  assert.match(await wrong.text(), /비밀번호가 맞지 않아요/);
  assert.equal(wrong.headers.get('set-cookie'), null);

  const right = await proxy(submit(virtualPassword));
  assert.equal(right.status, 303);
  assert.equal(right.headers.get('location'), publicAddress + '/sources');
  const cookie = right.headers.get('set-cookie');
  for (const part of ['about-me-access=', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) assert.equal(cookie.includes(part), true, part);
  assert.equal(cookie.includes(virtualPassword), false);

  const token = cookie.split(';')[0].split('=')[1];
  const allowed = await proxy(request('/ask', { headers: { cookie: 'about-me-access=' + token } }));
  assert.equal(allowed.headers.get('x-middleware-next'), '1');
  // 다른 사이트로 보내는 복귀 주소는 홈으로 바꾼다.
  assert.equal((await proxy(submit(virtualPassword, '//evil.example'))).headers.get('location'), publicAddress + '/');
}));

test('접속 쿠키는 만료되거나 비밀번호가 바뀌면 통과하지 않고, 위조 값도 거부한다', () => {
  const issued = createAccessToken({ password: virtualPassword, now: 1_000 });
  assert.equal(verifyAccessToken({ password: virtualPassword, token: issued.value, now: 2_000 }), true);
  assert.equal(verifyAccessToken({ password: virtualPassword, token: issued.value, now: 1_000 + issued.maxAge * 1000 + 1 }), false);
  assert.equal(verifyAccessToken({ password: 'changed', token: issued.value, now: 2_000 }), false);
  for (const forged of [undefined, '', 'abc', '9999999999999.deadbeef', issued.value.replace(/.$/, (c) => c === '0' ? '1' : '0')]) {
    assert.equal(verifyAccessToken({ password: virtualPassword, token: forged, now: 2_000 }), false, String(forged));
  }
  assert.equal(safeReturnPath('/ask'), '/ask');
  for (const unsafe of ['https://evil.example', '//evil.example', '/\\evil.example', '/__access', 7]) assert.equal(safeReturnPath(unsafe), '/');
});
