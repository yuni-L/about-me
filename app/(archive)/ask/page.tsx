import type { Metadata } from 'next';
import { AskScreen } from '../../notion/ask';
import { getInitialNotionContext } from '../../notion/home-summary';
import { askReadiness } from '../../notion/question-contract';
import { questionStorageScope } from '../../notion/question-runtime';

export const metadata: Metadata = {
  title: '독서노트에 질문하기 · about-me',
  referrer: 'no-referrer',
};

// 자유 질문 화면. 질문 가능 여부는 홈과 같은 세션 요약으로 첫 렌더에서 판단한다.
export default async function AskPage() {
  const context = await getInitialNotionContext();
  const readiness = askReadiness(context?.summary);
  const session = context?.session;
  const result = context?.summary.latestReading;
  const storageScope = readiness === 'ready' && session && result ? questionStorageScope({ session, result }) : undefined;
  const storage = context?.summary.questionStorage;
  const screenKey = [storage?.identity, storageScope, readiness].join(':');
  return <AskScreen key={screenKey} readiness={readiness} storageScope={storageScope}
    storageIdentity={storage?.identity} storageExpiresAt={storage?.expiresAt} />;
}
