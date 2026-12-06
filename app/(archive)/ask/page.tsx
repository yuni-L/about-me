import type { Metadata } from 'next';
import { AskScreen } from '../../notion/ask';
import { discoveryContext } from '../../notion/discovery-contract';
import { getInitialNotionContext } from '../../notion/home-summary';
import { askReadiness } from '../../notion/question-contract';
import { questionNoteKeys, questionStorageScope } from '../../notion/question-runtime';

export const metadata: Metadata = {
  title: '독서노트에 질문하기 · about-me',
  referrer: 'no-referrer',
};

// 서버가 발견의 현재 범위를 확인한다. 주소가 잘못됐으면 자유 질문 범위와 안내를 보낸다.
export default async function AskPage({ searchParams }: { searchParams: Promise<{ discovery?: string | string[] }> }) {
  const [context, { discovery: requested }] = await Promise.all([getInitialNotionContext(), searchParams]);
  const readiness = askReadiness(context?.summary);
  const session = context?.session;
  const result = context?.summary.latestReading;
  const discovery = typeof requested === 'string' ? discoveryContext(context?.summary, requested) : undefined;
  const canAsk = readiness === 'ready' && session && result;
  const freeStorageScope = canAsk ? questionStorageScope({ session, result }) : undefined;
  const storageScope = canAsk && discovery ? questionStorageScope({ session, result, discoveryId: discovery.discoveryId }) : freeStorageScope;
  const storage = context?.summary.questionStorage;
  // 지금 질문 범위에 있는 노트의 해시. 이전 범위의 기록이 지금 읽을 수 없는 노트를 담았는지 화면이 대조한다.
  // 원래 Notion ID는 보내지 않고, 분석 결과가 없으면 빈 목록이다.
  const availableNoteKeys = storage ? (session && result ? questionNoteKeys({ session, result, identity: storage.identity }) : []) : undefined;
  const unavailableDiscovery = requested !== undefined && !discovery;
  const screenKey = [storage?.identity, storageScope, readiness, discovery?.discoveryId, unavailableDiscovery].join(':');
  return <AskScreen key={screenKey} readiness={readiness} storageScope={storageScope} freeStorageScope={freeStorageScope}
    storageIdentity={storage?.identity} storageExpiresAt={storage?.expiresAt} initialDiscovery={discovery}
    unavailableDiscovery={unavailableDiscovery} availableNoteKeys={availableNoteKeys} />;
}
