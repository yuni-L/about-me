'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AnswerPanel, ComparisonAnswer } from '../ask-answer';
import { DiscoveryContent } from '../discovery-home';
import type { Discovery } from '../reading-contract';
import type { DemoComparison, DemoData } from './demo-data';
import styles from '../settings.module.css';

// 예시 둘러보기 화면. 발견 홈과 같은 컴포넌트로 저장된 발견을 그리고, 미리 받은 질문 3개의 답을 칩으로 연다.
// 서버 요청(연결 요약·분석·질문·비교)을 하나도 보내지 않으며, 자유 질문·다시 분석·원문 링크는 보여주지 않는다.
export function DemoScreen({ result, questions, comparisons }: DemoData) {
  const [selected, setSelected] = useState<number>();
  // 칩을 누를 때마다 올려, 같은 칩을 다시 눌러도 답변 시작으로 다시 맞춘다.
  const [revealRequest, setRevealRequest] = useState(0);
  const banner = useRef<HTMLDivElement>(null);
  const answerArea = useRef<HTMLDivElement>(null);
  const chipRow = useRef<HTMLDivElement>(null);
  // 화면 위 고정 띠에 가리지 않도록 띠 높이만큼 여백을 두고 대상의 시작으로 스크롤한다. 움직임 줄이기 설정이면 바로 이동한다.
  const scrollToStart = (target: HTMLElement) => {
    target.style.scrollMarginTop = (banner.current?.offsetHeight ?? 0) + 12 + 'px';
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
  };
  // 답을 다 읽은 뒤 질문 칩 줄로 돌아가 지금 선택된 칩에 포커스를 둔다.
  const backToChips = () => {
    if (!chipRow.current) return;
    scrollToStart(chipRow.current);
    chipRow.current.querySelector<HTMLElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
  };
  // 답은 칩 아래에 그려져 화면 밖에 열릴 수 있으므로, 답변 제목을 고정 띠 바로 아래로 스크롤하고 포커스를 옮긴다.
  // 이미 보이는 답도 시작으로 맞추고, 움직임 줄이기 설정이면 애니메이션 없이 바로 이동한다.
  useEffect(() => {
    if (!revealRequest) return;
    const heading = answerArea.current?.querySelector<HTMLElement>('h2');
    if (!heading) return;
    scrollToStart(heading);
    heading.focus({ preventScroll: true });
  }, [revealRequest]);
  const discoveries = result.findings ?? [];
  const chosen = selected === undefined ? undefined : questions[selected];
  return <div className={styles.settingsHome}>
    <div ref={banner} className={styles.demoBanner} role="note">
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
        <div ref={chipRow} className={styles.demoChips}>
          {questions.map((item, index) => <button key={item.question} type="button" className={styles.demoChip}
            aria-pressed={selected === index} onClick={() => {
              setSelected(index);
              setRevealRequest((current) => current + 1);
            }}>{item.question}</button>)}
        </div>
        <div ref={answerArea}>
          {chosen && <AnswerPanel key={selected} id={'demo-' + selected} question={chosen.question} answer={chosen.answer} focusHeading />}
          {chosen && <button type="button" className={styles.textButton} onClick={backToChips}>↑ 다른 질문 고르기</button>}
        </div>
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
