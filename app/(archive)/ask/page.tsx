import type { Metadata } from 'next';
import { AskScreen } from '../../notion/ask';
import { getInitialNotionContext } from '../../notion/home-summary';
import { askReadiness } from '../../notion/question-contract';
import { questionNoteKeys, questionStorageScope } from '../../notion/question-runtime';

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
  // 지금 질문 범위에 있는 노트의 해시. 이전 범위의 기록이 지금 읽을 수 없는 노트를 담았는지 화면이 대조한다.
  // 원래 Notion ID는 보내지 않고, 분석 결과가 없으면 빈 목록이다.
  const availableNoteKeys = storage ? (session && result ? questionNoteKeys({ session, result, identity: storage.identity }) : []) : undefined;
  const screenKey = [storage?.identity, storageScope, readiness].join(':');
  return <AskScreen key={screenKey} readiness={readiness} storageScope={storageScope}
    storageIdentity={storage?.identity} storageExpiresAt={storage?.expiresAt} availableNoteKeys={availableNoteKeys} />;
}
