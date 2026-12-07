import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  accessCookie, accessPath, appOrigin, createAccessToken, isLoopbackRequest, passwordMatches, safeReturnPath, verifyAccessToken,
} from './app/notion/public-access';
import { appPath, cookiePath } from './app/notion/base-path';

// 외부 공개 접속의 접속 비밀번호. ABOUT_ME_ACCESS_PASSWORD가 있을 때만 동작하고, 이 컴퓨터에서 직접 연 요청(루프백)은 면제한다.
// 비밀번호가 맞으면 서명한 접속 쿠키(HttpOnly·Secure·SameSite=Lax)를 주고, 없거나 틀리면 모든 화면·API를 막는다.
export async function proxy(request: NextRequest) {
  const password = process.env.ABOUT_ME_ACCESS_PASSWORD;
  if (!password || isLoopbackRequest(request.headers)) return NextResponse.next();

  // 하위 경로에 띄웠어도 nextUrl.pathname은 접두어를 뺀 앱 안 경로다. 주소를 만들 때만 접두어를 붙인다.
  const { pathname, search } = request.nextUrl;
  if (pathname === accessPath && request.method === 'POST') {
    const form = await request.formData().catch(() => undefined);
    const attempt = form?.get('password');
    const returnPath = safeReturnPath(form?.get('next'));
    if (typeof attempt === 'string' && passwordMatches({ password, attempt })) {
      const token = createAccessToken({ password });
      // 터널 뒤에서는 요청 주소가 내부 주소일 수 있어, 돌아갈 주소는 설정한 공개 출처 기준으로 만든다(경로는 앱 안으로만).
      const location = new URL(appPath(returnPath), appOrigin(request) ?? request.nextUrl.origin);
      return new Response(null, { status: 303, headers: {
        Location: location.href, 'Cache-Control': 'no-store',
        'Set-Cookie': accessCookie + '=' + token.value + '; Path=' + cookiePath() + '; Max-Age=' + token.maxAge + '; HttpOnly; Secure; SameSite=Lax',
      } });
    }
    // 틀린 비밀번호는 짧게 늦춰 연속 시도를 느리게 한다.
    await new Promise((resolve) => setTimeout(resolve, 400));
    return accessPage({ returnPath, failed: true });
  }

  if (verifyAccessToken({ password, token: request.cookies.get(accessCookie)?.value })) return NextResponse.next();
  if (pathname.startsWith('/api/')) {
    return Response.json({ message: '접속 비밀번호가 필요해요. 화면을 새로고침해 주세요.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  return accessPage({ returnPath: safeReturnPath(pathname + search), failed: false });
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => '&#' + character.charCodeAt(0) + ';');

// 외부 자원 없이 이 응답 하나로 그리는 비밀번호 화면. 틀렸을 때도 같은 화면에 한 줄로 알린다.
function accessPage({ returnPath, failed }: { returnPath: string; failed: boolean }) {
  const html = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>접속 비밀번호 · about-me</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: system-ui, sans-serif; background: #f7f5f0; color: #222; }
  form { width: min(360px, calc(100vw - 48px)); display: grid; gap: 12px; }
  h1 { margin: 0 0 4px; font-size: 1.25rem; }
  label { font-size: .9rem; }
  input { min-height: 44px; padding: 0 12px; font: inherit; border: 1px solid #bbb; border-radius: 8px; }
  button { min-height: 44px; font: inherit; border: 0; border-radius: 8px; background: #2d4a3e; color: #fff; cursor: pointer; }
  p { margin: 0; color: #a33; font-size: .9rem; }
</style></head>
<body><form method="post" action="${escapeHtml(appPath(accessPath))}">
  <h1>about-me</h1>
  <label for="password">접속 비밀번호</label>
  <input id="password" name="password" type="password" autocomplete="current-password" required autofocus${failed ? ' aria-describedby="error"' : ''}>
  <input type="hidden" name="next" value="${escapeHtml(returnPath)}">
  ${failed ? '<p id="error" role="alert">비밀번호가 맞지 않아요.</p>' : ''}
  <button type="submit">들어가기</button>
</form></body></html>`;
  return new Response(html, { status: 401, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}
