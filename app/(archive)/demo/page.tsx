import type { Metadata } from 'next';
import { DemoScreen } from '../../notion/demo/demo-screen';
import { demoData } from '../../notion/demo/demo-data';

export const metadata: Metadata = { title: '예시 독서노트로 둘러보기 · about-me', referrer: 'no-referrer' };

// 로그인·연결 없이 저장된 예시 분석 결과만 보여준다. 세션을 읽지 않으므로 빌드 때 정적 화면이 된다.
export default function DemoPage() {
  const { result, comparisons } = demoData();
  return <DemoScreen result={result} comparisons={comparisons} />;
}
