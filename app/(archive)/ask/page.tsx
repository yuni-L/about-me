import type { Metadata } from 'next';
import { AskScreen } from '../../notion/ask';
import { getInitialNotionSummary } from '../../notion/home-summary';
import { askReadiness } from '../../notion/question-contract';

export const metadata: Metadata = {
  title: '독서노트에 질문하기 · about-me',
  referrer: 'no-referrer',
};

// 자유 질문 화면. 질문 가능 여부는 홈과 같은 세션 요약으로 첫 렌더에서 판단한다.
export default async function AskPage() {
  return <AskScreen readiness={askReadiness(await getInitialNotionSummary())} />;
}
