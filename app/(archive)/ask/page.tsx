import Link from 'next/link';
import styles from '../../notion/settings.module.css';

export default function AskPage() {
  return <main className={styles.main}>
    <h1>독서노트에 질문하기</h1>
    <p>현재는 Notion 연결과 소스 접근을 확인할 수 있어요. 실제 독서노트 질문은 준비 중이에요.</p>
    <Link href="/">Notion 연결과 소스 설정으로 돌아가기</Link>
  </main>;
}
