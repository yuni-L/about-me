import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { browserSession, loopbackOrigin, privateHeaders } from '../../../notion/http';
import { finishAuthorization } from '../../../notion/notion-client';
import { persistConnections, runSessionWork } from '../../../notion/session';

export const runtime = 'nodejs';

// Notion에서 돌아오면 현재 브라우저 세션에서 시작한 승인만 토큰으로 교환한다.
export async function GET(request: NextRequest) {
  const origin = loopbackOrigin(request);
  if (!origin) return new Response(null, { status: 403, headers: privateHeaders });
  const page = new URL('/', origin);
  const session = browserSession({ request, origin });
  let status = 'invalid';

  if (session && !session.busy) {
    try {
      status = await runSessionWork({
        session,
        run: () => finishAuthorization({ session, parameters: request.nextUrl.searchParams }),
      });
      if (status === 'connected') persistConnections();
    } catch {
      status = 'failed';
    }
  }

  // 홈 URL에는 앱이 정한 결과값만 붙인다. 승인 코드, state, Notion 오류 원문은 전달하지 않는다.
  page.searchParams.set('connection', status);
  return NextResponse.redirect(page, { status: 303, headers: privateHeaders });
}
