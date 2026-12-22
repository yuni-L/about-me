import type { Metadata } from 'next';
import { ComparisonScreen } from '../../../notion/comparison-screen';
import { discoveryContext } from '../../../notion/discovery-contract';
import { getInitialNotionSummary } from '../../../notion/home-summary';

export const metadata: Metadata = { title: '근거 기록 비교 · about-me', referrer: 'no-referrer' };

// 잘못되거나 비교할 수 없는 발견은 본문을 읽지 않고 발견 홈으로 안내한다.
export default async function ComparePage({ params }: { params: Promise<{ discoveryId: string }> }) {
  const [{ discoveryId }, summary] = await Promise.all([params, getInitialNotionSummary()]);
  const discovery = summary?.discoveryActions?.[discoveryId]?.compare ? discoveryContext(summary, discoveryId) : undefined;
  const connection = summary?.questionStorage?.identity;
  const screenKey = [discoveryId, connection, summary?.latestReading?.finishedAt, discovery?.noteCount].join(':');
  return <ComparisonScreen key={screenKey} discovery={discovery} connection={connection} />;
}
