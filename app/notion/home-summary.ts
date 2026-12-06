import { cookies, headers } from 'next/headers';
import { loopbackOrigin } from './http';
import { getSession, notionSessionCookie, summarizeSession } from './session';

// 발견 홈과 소스 관리의 첫 렌더에서 같은 브라우저 세션을 복원한다.
export async function getInitialNotionSummary() {
  const [requestHeaders, cookieStore] = await Promise.all([headers(), cookies()]);
  const origin = loopbackOrigin({ headers: requestHeaders });
  const identifier = cookieStore.get(notionSessionCookie)?.value;
  if (origin && identifier) return summarizeSession(getSession({ identifier, origin }));
}
