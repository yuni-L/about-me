import type { Metadata } from 'next';
import { getInitialNotionSummary } from '../../notion/home-summary';
import { NotionSettings } from '../../notion/settings';

export const metadata: Metadata = {
  title: '연결한 독서노트 · about-me',
  referrer: 'no-referrer',
};

// 주소 추가·연결·재승인과 분석 시작을 맡는 독서노트 관리 화면. 홈과 같은 세션 상태로 첫 렌더를 그린다.
export default async function SourcesPage() {
  return <NotionSettings initialSummary={await getInitialNotionSummary()} view="sources" />;
}
