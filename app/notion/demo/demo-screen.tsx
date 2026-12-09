'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ComparisonAnswer } from '../ask-answer';
import { DiscoveryScreen } from '../discovery-home';
import type { Discovery, ReadingStatus } from '../reading-contract';
import type { DemoComparison, DemoData } from './demo-data';
import styles from '../settings.module.css';

// 예시 둘러보기 화면 위에 고정하는 안내 띠. 스크롤 도우미(revealStart)가 data-sticky-banner로 높이를 읽는다.
export function DemoBanner() {
  return <div className={styles.demoBanner} role="note" data-sticky-banner>
    <p>예시 독서노트를 실제로 분석한 결과예요</p>
    <Link className={styles.demoBannerLink} href="/sources">내 노션 연결하기</Link>
  </div>;
}

// 다시 분석을 누르면 실제 분석과 같은 단계(목록 읽기 → 본문 읽기 → 발견 만들기)를 몇 초 동안 보여 준 뒤 저장된 발견으로 끝낸다.
// 서버를 부르지 않는다. 단계마다 [단계, 걸리는 밀리초].
const replaySteps: Array<[ReadingStatus['phase'], number]> = [['list', 900], ['body', 2200], ['analyzing', 1400]];
const tick = 100;

function useReplay(total: number) {
  const [reading, setReading] = useState<ReadingStatus>();
  const [ended, setEnded] = useState('');
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(timer.current), []);
  const start = () => {
    clearInterval(timer.current);
    setEnded('');
    const started = Date.now();
    const run = () => {
      let elapsed = Date.now() - started;
      for (const [phase, duration] of replaySteps) {
        if (elapsed < duration) {
          const share = Math.min(total, Math.floor((elapsed / duration) * total) + 1);
          setReading({ identifier: 'demo-replay', phase, listed: phase === 'list' ? share : total,
            processed: phase === 'body' ? share : total, total, read: total });
          return;
        }
        elapsed -= duration;
      }
      clearInterval(timer.current);
      setReading(undefined);
    };
    run();
    timer.current = setInterval(run, tick);
  };
  const cancel = () => {
    clearInterval(timer.current);
    setReading(undefined);
    setEnded('분석을 취소했어요. 예시 발견은 그대로예요.');
  };
  return { reading, ended, start, cancel };
}

// 예시 발견 홈. 실제 발견 홈 화면을 그대로 쓰고, 질문은 /demo/ask, 다시 분석은 재연으로 바꾼다. 원문 링크와 독서노트 관리는 없다.
export function DemoScreen({ result, comparisons }: Pick<DemoData, 'result' | 'comparisons'>) {
  const replay = useReplay(result.notes.length);
  const isReading = Boolean(replay.reading);
  return <DiscoveryScreen connected result={result} reading={replay.reading} ended={replay.ended} isReading={isReading} notice="" activity=""
    startEnabled={!isReading} startReason="" analysisConfigured sourceNames={[]} onStart={replay.start} onCancel={replay.cancel}
    variant={{ banner: <DemoBanner />, home: '/demo', ask: '/demo/ask', startNote: '예시에서는 미리 받은 분석 결과를 보여 드려요',
      cardActions: (discovery) => <DemoComparisonToggle discovery={discovery} comparison={discovery.discoveryId ? comparisons[discovery.discoveryId] : undefined} /> }} />;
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
