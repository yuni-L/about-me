import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getSession, legacyNotionSessionCookie, notionSessionCookie, summarizeSession } from './session';

export const privateHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

// 로컬 루프백 주소에서만 Notion 연결을 허용하고 콜백에 쓸 출처를 만든다.
export function loopbackOrigin(request: { headers: Headers }) {
  const host = request.headers.get('host');
  if (!host || !/^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/.test(host)) return;
  const address = 'http://' + host;
  return URL.canParse(address) ? new URL(address).origin : undefined;
}

// 브라우저가 Origin을 생략하거나 null로 보내면 Sec-Fetch-Site로 같은 출처인지 확인한다.
export function isSameOriginRequest(request: NextRequest, expectedOrigin: string) {
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin') return false;
  if (origin === expectedOrigin) return true;
  return (!origin || origin === 'null') && fetchSite === 'same-origin';
}

export function browserSession({ request, origin }: { request: NextRequest; origin: string }) {
  const identifier = (request.cookies.get(notionSessionCookie) ?? request.cookies.get(legacyNotionSessionCookie))?.value;
  return getSession({ identifier, origin });
}

// 화면에 필요한 세션 요약을 보내고 새 세션이 생성된 요청에만 HttpOnly 쿠키를 설정한다.
export function sessionResponse({ session, message, authorizationAddress, status, writeCookie }: {
  session?: ReturnType<typeof browserSession>;
  message?: string;
  authorizationAddress?: string;
  status?: number;
  writeCookie?: boolean;
}) {
  const response = NextResponse.json({ ...summarizeSession(session), message, authorizationAddress }, { status, headers: privateHeaders });
  if (writeCookie && session) {
    response.cookies.set(notionSessionCookie, session.identifier, {
      httpOnly: true, sameSite: 'lax', maxAge: Math.max(0, Math.ceil((session.expiresAt - Date.now()) / 1000)), path: '/',
    });
  }
  return response;
}
