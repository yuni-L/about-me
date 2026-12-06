import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { loopbackOrigin } from '../notion/http';
import { getSession, notionSessionCookie, summarizeSession } from '../notion/session';
import { NotionSettings } from '../notion/settings';

export const metadata: Metadata = {
  title: 'Notion 독서노트 연결 · about-me',
  referrer: 'no-referrer',
};

// 새로고침과 서버 재시작 후에도 내 브라우저의 마지막 결과를 첫 렌더에서 읽는다.
export default async function Home() {
  const [requestHeaders, cookieStore] = await Promise.all([headers(), cookies()]);
  const origin = loopbackOrigin({ headers: requestHeaders });
  const identifier = cookieStore.get(notionSessionCookie)?.value;
  const initialSummary = origin && identifier ? summarizeSession(getSession({ identifier, origin })) : undefined;
  return <NotionSettings initialSummary={initialSummary} />;
}
