import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { appOrigin, isSameOriginRequest, isSecureOrigin } from './public-access';
import { getSession, legacyNotionSessionCookie, notionSessionCookie, summarizeSession } from './session';
import { cookiePath } from './base-path';
import type { NotionSearchResult } from './source';

export const privateHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

// 로컬 루프백 주소나 설정한 공개 주소에서만 Notion 연결을 허용하고 콜백에 쓸 출처를 만든다(판정은 public-access).
// 같은 출처 판정은 세션을 쓰지 않는 예시 질문 API도 쓰도록 public-access에 둔다.
export { appOrigin, isSameOriginRequest };

export function browserSession({ request, origin }: { request: NextRequest; origin: string }) {
  const identifier = (request.cookies.get(notionSessionCookie) ?? request.cookies.get(legacyNotionSessionCookie))?.value;
  return getSession({ identifier, origin });
}

// 화면에 필요한 세션 요약을 보내고 새 세션이 생성된 요청에만 HttpOnly 쿠키를 설정한다.
export function sessionResponse({ session, message, authorizationAddress, searchResults, status, writeCookie, origin }: {
  session?: ReturnType<typeof browserSession>;
  origin?: string;
  message?: string;
  authorizationAddress?: string;
  searchResults?: NotionSearchResult[];
  status?: number;
  writeCookie?: boolean;
}) {
  const response = NextResponse.json({ ...summarizeSession(session), message, authorizationAddress, searchResults }, { status, headers: privateHeaders });
  if (writeCookie && session) {
    response.cookies.set(notionSessionCookie, session.identifier, {
      // 공개 https 주소로 열었으면 쿠키도 https에서만 보낸다.
      httpOnly: true, secure: isSecureOrigin(origin), sameSite: 'lax', maxAge: Math.max(0, Math.ceil((session.expiresAt - Date.now()) / 1000)), path: cookiePath(),
    });
  }
  return response;
}
