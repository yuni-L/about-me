'use client';

import Link from 'next/link';
import styles from '../settings.module.css';

// 예시 진입 재연 표시. 버튼으로 들어온 경우에만 남기고, /demo가 한 번 읽고 지운다(새로고침·직접 주소 진입은 재연하지 않는다).
export const demoIntroKey = 'about-me-demo:intro';
const introWindow = 10_000;

// 빈 홈과 연결 전 독서노트 관리의 보조 버튼 [예시 독서노트로 둘러보기].
export function DemoEntryLink() {
  return <Link className={styles.barLink} href="/demo" onClick={() => {
    try { sessionStorage.setItem(demoIntroKey, String(Date.now())); } catch { /* 저장소를 못 쓰면 결과를 바로 보여준다. */ }
  }}>예시 독서노트로 둘러보기</Link>;
}

// 방금 버튼으로 들어왔는지 확인하고 표시를 지운다.
export function takeDemoIntro() {
  try {
    const value = Number(sessionStorage.getItem(demoIntroKey));
    sessionStorage.removeItem(demoIntroKey);
    return Number.isFinite(value) && value > 0 && Date.now() - value < introWindow;
  } catch {
    return false;
  }
}
