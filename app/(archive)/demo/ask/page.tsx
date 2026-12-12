import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { AskScreen } from '../../../notion/ask';
import { DemoBanner } from '../../../notion/demo/demo-screen';
import { demoData } from '../../../notion/demo/demo-data';
import { demoBrowserId, demoBrowserLimit, demoClientKey, demoCookie, demoRemaining } from '../../../notion/demo/demo-quota';
import { demoQuestionIdentity } from '../../../notion/question-storage';

export const metadata: Metadata = { title: '예시 독서노트에 질문하기 · about-me', referrer: 'no-referrer' };

// 예시 질문 화면. 실제 질문 화면을 그대로 쓰되 예시 질문 API·예시 기록·남은 횟수·미리 받은 질문을 준다.
// 사용자 세션과 Notion 연결은 읽지 않고, 이 브라우저의 예시 쿠키로 남은 횟수만 계산한다.
export default async function DemoAskPage() {
  const browserId = demoBrowserId((await cookies()).get(demoCookie)?.value);
  const clientKey = demoClientKey(await headers());
  const { questions } = demoData();
  return <AskScreen readiness={process.env.ANTHROPIC_API_KEY ? 'ready' : 'analysis-unconfigured'}
    storageIdentity={demoQuestionIdentity} storageScope="demo"
    demo={{ banner: <DemoBanner />, remaining: demoRemaining({ browserId, clientKey }), limit: demoBrowserLimit, presets: questions }} />;
}
