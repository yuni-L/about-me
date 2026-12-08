import type { NextRequest } from 'next/server';
import { executeConnectionAction } from '../../notion/connection-actions';
import { browserSession, isSameOriginRequest, appOrigin, sessionResponse } from '../../notion/http';
import { questionConnectionHeader } from '../../notion/question-contract';
import { notionSessionCookie, persistConnections, summarizeSession } from '../../notion/session';
import { connectionStorageWarning } from '../../notion/source';

export const runtime = 'nodejs';

const unsupportedOriginMessage = '이 주소에서는 Notion에 연결할 수 없어요. 이 컴퓨터의 http://localhost:3000/이나 설정한 공개 주소로 열어 주세요.';

// 첫 화면과 OAuth 복귀 시 브라우저 세션의 현재 상태를 읽는다.
export function GET(request: NextRequest) {
  const origin = appOrigin(request);
  if (!origin) return sessionResponse({ status: 403, message: unsupportedOriginMessage });
  const session = browserSession({ request, origin });
  // 기존 API 경로 쿠키가 있으면 홈에서도 같은 세션을 복원할 수 있도록 루트 쿠키를 발급한다.
  return sessionResponse({ session, origin, writeCookie: Boolean(session && !request.cookies.has(notionSessionCookie)) });
}

// 요청 출처와 JSON 형식을 검사한 뒤 유효한 요청만 세션 액션으로 전달한다.
export async function POST(request: NextRequest) {
  const origin = appOrigin(request);
  if (!origin) return sessionResponse({ status: 403, message: unsupportedOriginMessage });
  if (!isSameOriginRequest(request, origin)) {
    return sessionResponse({ status: 403, message: '브라우저에서 요청을 보낸 앱 주소를 확인하지 못했어요. 앱 주소를 새 탭에 직접 열어 주세요.' });
  }
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? '')) {
    return sessionResponse({ status: 415, message: '연결 요청 형식이 올바르지 않아요. 페이지를 새로고침해 주세요.' });
  }

  const existingSession = browserSession({ request, origin });
  const requestText = await request.text();
  if (requestText.length > 4096) {
    return sessionResponse({ session: existingSession, status: 413, message: '링크가 너무 길어요.' });
  }

  let input: Record<string, unknown>;
  try {
    const parsedInput: unknown = JSON.parse(requestText);
    if (!parsedInput || typeof parsedInput !== 'object' || Array.isArray(parsedInput)) throw new Error('Expected a JSON object');
    input = parsedInput as Record<string, unknown>;
  } catch {
    return sessionResponse({ session: existingSession, status: 400, message: '요청을 읽을 수 없어요.' });
  }

  // 검색과 목록 추가에 사용한 연결이 다른 탭에서 바뀌면 이전 화면의 요청을 실행하지 않는다.
  const expectedConnection = request.headers.get(questionConnectionHeader);
  const checkConnection = expectedConnection !== null || input.action === 'disconnect';
  if (checkConnection && expectedConnection !== summarizeSession(existingSession).questionStorage?.identity) {
    return sessionResponse({ session: existingSession, status: 409, message: 'Notion 연결이 바뀌었어요. 연결을 확인해 주세요.' });
  }
  const credentialsBeforeSearch = existingSession?.tokens;
  const result = await executeConnectionAction({ input, existingSession, origin, signal: request.signal });
  const managesOwnStorage = input.action === 'start-reading' || input.action === 'cancel-reading' || input.action === 'disconnect';
  const searchUnchanged = input.action === 'search' && result.session?.tokens === credentialsBeforeSearch;
  if (result.session && !managesOwnStorage && !searchUnchanged) {
    try { persistConnections(); } catch {
      return sessionResponse({ ...result, origin, status: 503, message: connectionStorageWarning });
    }
  }
  return sessionResponse({ ...result, origin });
}
