'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AnswerPanel, ComparisonAnswer } from '../ask-answer';
import { DiscoveryContent } from '../discovery-home';
import type { Discovery } from '../reading-contract';
import type { DemoComparison, DemoData } from './demo-data';
import styles from '../settings.module.css';

// 예시 둘러보기 화면. 발견 홈과 같은 컴포넌트로 저장된 발견을 그리고, 미리 받은 질문 3개의 답을 칩으로 연다.
// 서버 요청(연결 요약·분석·질문·비교)을 하나도 보내지 않으며, 자유 질문·다시 분석·원문 링크는 보여주지 않는다.
export function DemoScreen({ result, questions, comparisons }: DemoData) {
  const [selected, setSelected] = useState<number>();
  const discoveries = result.findings ?? [];
  const chosen = selected === undefined ? undefined : questions[selected];
  return <div className={styles.settingsHome}>
    <div className={styles.demoBanner} role="note">
      <p>예시 독서노트를 실제로 분석한 결과예요</p>
      <Link className={styles.demoBannerLink} href="/sources">내 노션 연결하기</Link>
    </div>
    <header className={styles.header}><Link className={styles.wordmark} href="/">about-me</Link></header>
    <main className={styles.discoveryHome} aria-labelledby="discovery-heading">
      <h1 id="discovery-heading" className={styles.discoveryTitle}>독서노트에서 찾은 발견</h1>
      <div className={styles.summaryBar}>
        <p className={styles.lastAnalysis}>예시 독서노트 {result.notes.length}건 · 지어낸 책과 노트예요</p>
      </div>
      <DiscoveryContent result={result} discoveries={discoveries} removedSources={[]}
        cardActions={(discovery) => <DemoComparisonToggle discovery={discovery} comparison={discovery.discoveryId ? comparisons[discovery.discoveryId] : undefined} />} />
      <section className={styles.demoQuestions} aria-labelledby="demo-question-heading">
        <h2 id="demo-question-heading">독서노트에 질문하기</h2>
        <p className={styles.askScope}>질문을 누르면 미리 받아 둔 실제 답변을 보여 드려요.</p>
        <div className={styles.demoChips}>
          {questions.map((item, index) => <button key={item.question} type="button" className={styles.demoChip}
            aria-pressed={selected === index} onClick={() => setSelected(index)}>{item.question}</button>)}
        </div>
        {chosen && <AnswerPanel key={selected} id={'demo-' + selected} question={chosen.question} answer={chosen.answer} />}
      </section>
    </main>
  </div>;
}

// 변화 발견의 '근거 기록 비교하기'. 서버 대신 저장된 두 시점의 노트 글을 카드 안에 펼친다.
function DemoComparisonToggle({ discovery, comparison }: { discovery: Discovery; comparison?: DemoComparison }) {
  const [open, setOpen] = useState(false);
  if (!comparison) return null;
  return <div className={styles.demoComparison}>
    <div className={styles.summaryActions}>
      <button type="button" className={styles.barButton} aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        {open ? '비교 닫기' : '근거 기록 비교하기'}
      </button>
    </div>
    {open && <section aria-label={discovery.title + ' 근거 기록 비교'}>
      <ComparisonAnswer answer={comparison} notes={new Map(comparison.notes.map((note) => [note.id, note]))} />
    </section>}
  </div>;
}
