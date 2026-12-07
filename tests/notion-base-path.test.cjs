const assert = require('node:assert/strict');
const { registerHooks } = require('node:module');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { join } = require('node:path');
const { writeFileSync } = require('node:fs');

// 프로젝트의 확장자 없는 import와 next/server를 Node 테스트에서도 해석한다.
const root = pathToFileURL(join(__dirname, '..') + '/').href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(root) && !context.parentURL.includes('/node_modules/')) {
      if (specifier === 'next/server') return nextResolve('next/server.js', context);
      if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
});
const { appPath, cookiePath, normalizeBasePath } = require('../app/notion/base-path.ts');
const { createSession } = require('../app/notion/session.ts');
const { loadConnections } = require('../app/notion/session-storage.ts');
const { sessionResponse } = require('../app/notion/http.ts');
const { proxy } = require('../proxy.ts');
const { NextRequest } = require('next/server.js');
hooks.deregister();

// 하위 경로 없음('')과 있음('/about-me')을 같은 테스트로 확인한다.
const cases = [['', '루트'], ['/about-me', '하위 경로']];
const withBase = async (base, run) => {
  const previous = process.env.ABOUT_ME_APP_BASE_PATH;
  process.env.ABOUT_ME_APP_BASE_PATH = base;
  try { return await run(); } finally {
    if (previous === undefined) delete process.env.ABOUT_ME_APP_BASE_PATH; else process.env.ABOUT_ME_APP_BASE_PATH = previous;
  }
};

test('ABOUT_ME_BASE_PATH 값을 Next basePath 형식으로 맞추고, 이상한 값은 루트로 둔다', () => {
  for (const [value, expected] of [[undefined, ''], ['', ''], ['/', ''], ['/about-me', '/about-me'], ['about-me', '/about-me'], ['/about-me/', '/about-me'],
    ['/a/b', '/a/b'], ['/about me', ''], ['/x?y', '']]) {
    assert.equal(normalizeBasePath(value), expected, String(value));
  }
});

for (const [base, name] of cases) {
  test(name + ': 직접 만드는 주소·쿠키 경로·Notion 콜백 주소에 접두어를 붙인다', () => withBase(base, async () => {
    assert.equal(appPath('/api/notion'), base + '/api/notion');
    assert.equal(cookiePath(), base || '/');
    const session = createSession('http://127.0.0.1:3000');
    assert.equal(session.callbackAddress.href, 'http://127.0.0.1:3000' + base + '/api/notion/callback');
    const response = sessionResponse({ session, writeCookie: true, origin: 'http://127.0.0.1:3000' });
    assert.match(response.headers.get('set-cookie'), new RegExp('Path=' + (base || '/') + '(;|$)'));
  }));

  test(name + ': 저장된 세션은 지금 접두어의 콜백 주소일 때만 복원한다(접두어를 바꾸면 저장된 연결을 다시 만든다)', () => withBase(base, async () => {
    const other = base ? '' : '/about-me';
    const save = (path) => writeFileSync(join(process.env.ABOUT_ME_STATE_DIR, 'connections.json'), JSON.stringify({ version: 1, sessions: [{
      identifier: '11111111-1111-4111-8111-111111111111', callbackAddress: 'http://127.0.0.1:3000' + path + '/api/notion/callback',
      expiresAt: Date.now() + 60_000, reconnect: false, sources: [] }] }), { mode: 0o600 });
    save(base);
    assert.equal(loadConnections().length, 1);
    save(other);
    assert.equal(loadConnections().length, 0);
  }));

  test(name + ': 접속 비밀번호 화면·복귀 주소·접속 쿠키 경로가 접두어를 따른다', () => withBase(base, async () => {
    const previous = { origin: process.env.ABOUT_ME_PUBLIC_ORIGIN, password: process.env.ABOUT_ME_ACCESS_PASSWORD };
    process.env.ABOUT_ME_PUBLIC_ORIGIN = 'https://virtual-name.ngrok-free.app';
    process.env.ABOUT_ME_ACCESS_PASSWORD = 'virtual-test-password';
    try {
      const tunneled = { host: 'virtual-name.ngrok-free.app', 'x-forwarded-host': 'virtual-name.ngrok-free.app', 'x-forwarded-for': '203.0.113.7' };
      // Next는 하위 경로를 nextUrl.basePath로 떼어 넘긴다.
      const request = (path, init = {}) => new NextRequest('http://127.0.0.1:3000' + base + path, { ...init, headers: { ...tunneled, ...(init.headers ?? {}) }, nextConfig: { basePath: base || undefined } });
      const page = await proxy(request('/sources'));
      const html = await page.text();
      assert.match(html, new RegExp('action="' + base + '/__access"'));
      assert.match(html, /name="next" value="\/sources"/);
      const submitted = await proxy(request('/__access', { method: 'POST', body: new URLSearchParams({ password: 'virtual-test-password', next: '/sources' }),
        headers: { 'content-type': 'application/x-www-form-urlencoded' } }));
      assert.equal(submitted.status, 303);
      assert.equal(submitted.headers.get('location'), 'https://virtual-name.ngrok-free.app' + base + '/sources');
      assert.match(submitted.headers.get('set-cookie'), new RegExp('Path=' + (base || '/') + ';'));
    } finally {
      for (const [key, value] of [['ABOUT_ME_PUBLIC_ORIGIN', previous.origin], ['ABOUT_ME_ACCESS_PASSWORD', previous.password]]) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  }));
}
