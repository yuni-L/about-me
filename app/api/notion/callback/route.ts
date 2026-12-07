import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { browserSession, appOrigin, privateHeaders } from '../../../notion/http';
import { finishAuthorization } from '../../../notion/notion-client';
import { persistConnections, runSessionWork } from '../../../notion/session';
import { appPath } from '../../../notion/base-path';

export const runtime = 'nodejs';

// Notion에서 돌아오면 현재 브라우저 세션에서 시작한 승인만 토큰으로 교환한다.
export async function GET(request: NextRequest) {
  const origin = appOrigin(request);
  if (!origin) return new Response(null, { status: 403, headers: privateHeaders });
  const session = browserSession({ request, origin });
  let status = 'invalid';
  let storageFailed = false;
  let returnPath = '/';

  if (session && !session.busy) {
    const authorization = session.authorization;
    try {
      status = await runSessionWork({
        session,
        run: () => finishAuthorization({ session, parameters: request.nextUrl.searchParams }),
      });
    } catch {
      status = 'failed';
    }
    // state 검증으로 실제 소모된 승인 요청의 경로만 사용한다.
    if (authorization?.returnPath === '/sources' && !session.authorization) returnPath = '/sources';
    if (status === 'connected') {
      // 이미 발급받은 토큰은 메모리에서 사용할 수 있으므로 디스크 저장 실패와 연결 실패를 구분한다.
      try { persistConnections(); } catch { storageFailed = true; }
    }
  }

  // 복귀 URL에는 앱이 정한 결과값만 붙인다. 승인 코드, state, Notion 오류 원문은 전달하지 않는다.
  // 복귀 경로('/'·'/sources')는 앱 안 경로라, 하위 경로에 띄웠으면 그 접두어를 붙여 돌려보낸다.
  const page = new URL(appPath(returnPath), origin);
  if (storageFailed) page.searchParams.set('connection-storage', 'failed');
  page.searchParams.set('connection', status);
  return NextResponse.redirect(page, { status: 303, headers: privateHeaders });
}
