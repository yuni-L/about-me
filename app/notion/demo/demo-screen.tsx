'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ComparisonAnswer } from '../ask-answer';
import { DiscoveryScreen } from '../discovery-home';
import type { Discovery, ReadingStatus } from '../reading-contract';
import type { DemoComparison, DemoData } from './demo-data';
import { takeDemoIntro } from './demo-entry';
import { allSourcesConfirmedText, connectedText } from '../source';
import { actionProgress, connectionCheckingText } from '../use-notion-connection';
import styles from '../settings.module.css';

// 예시 둘러보기 화면 위에 고정하는 안내 띠. 스크롤 도우미(revealStart)가 data-sticky-banner로 높이를 읽는다.
// 한 줄에 안내 문구, 주 동작(발견 화면에서는 질문하기, 질문 화면에서는 발견 보기), 글자 링크 '내 노션 연결하기'를 둔다.
// 좁은 화면에서는 문구를 화면 낭독기에만 남기고 두 동작을 한 줄로 유지한다. 진입 재연 중에는 동작을 숨긴다.
export function DemoBanner({ screen, actions = true }: { screen: 'home' | 'ask'; actions?: boolean }) {
  return <div className={styles.demoBanner} role="note" data-sticky-banner>
    <p className={styles.demoBannerText}>예시 독서노트 분석 결과</p>
    {actions && <>
      {screen === 'home'
        ? <Link className={styles.demoBannerAction} href="/demo/ask">독서노트에 질문하기</Link>
        : <Link className={styles.demoBannerAction} href="/demo">발견 보기</Link>}
      <Link className={styles.demoBannerLink} href="/sources">내 노션 연결하기</Link>
    </>}
  </div>;
}

// 재연 단계. activity는 실제 연결·확인 화면의 진행 문구, phase는 실제 분석 진행 표시(목록 읽기 → 본문 읽기 → 발견 만들기)다.
// duration은 단계에 머무는 밀리초. 움직임 줄이기 설정이면 단계 문구만 짧게 보여 준다.
type ReplayStep = { activity?: string; phase?: ReadingStatus['phase']; duration: number };
const analysisSteps: ReplayStep[] = [{ phase: 'list', duration: 800 }, { phase: 'body', duration: 1600 }, { phase: 'analyzing', duration: 1000 }];
// 예시 진입: 연결 확인 → 연결됨 → 예시 독서노트 주소 확인 → 분석 시작 → 분석 진행. 총 약 6.9초.
const introSteps: ReplayStep[] = [
  { activity: connectionCheckingText, duration: 700 },
  { activity: connectedText, duration: 700 },
  { activity: actionProgress['verify-pending'], duration: 800 },
  { activity: allSourcesConfirmedText(1), duration: 800 },
  { activity: actionProgress['start-reading'], duration: 500 },
  ...analysisSteps,
];
const reducedStep = 350;
const tick = 100;

// 서버를 부르지 않고 단계를 시간에 따라 넘긴다. 분석 단계는 노트 수를 시간에 비례해 센다. 끝나면 onFinish를 부른다.
function useReplay(total: number) {
  const [step, setStep] = useState<{ activity?: string; reading?: ReadingStatus }>();
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(timer.current), []);
  const stop = () => {
    clearInterval(timer.current);
    setStep(undefined);
  };
  const play = (steps: ReplayStep[], onFinish?: () => void) => {
    clearInterval(timer.current);
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const started = Date.now();
    const run = () => {
      let elapsed = Date.now() - started;
      for (const item of steps) {
        const duration = reduceMotion ? reducedStep : item.duration;
        if (elapsed < duration) {
          const share = reduceMotion ? total : Math.min(total, Math.floor((elapsed / duration) * total) + 1);
          setStep(item.phase ? { reading: { identifier: 'demo-replay', phase: item.phase, listed: item.phase === 'list' ? share : total,
            processed: item.phase === 'body' ? share : total, total, read: total } } : { activity: item.activity });
          return;
        }
        elapsed -= duration;
      }
      stop();
      onFinish?.();
    };
    run();
    timer.current = setInterval(run, tick);
  };
  return { ...step, play, stop };
}

// 예시 발견 홈. 실제 발견 홈 화면을 그대로 쓰고, 질문은 /demo/ask, 다시 분석은 재연으로 바꾼다. 원문 링크와 독서노트 관리는 없다.
// 빈 홈·독서노트 관리의 버튼으로 들어왔을 때만 연결부터 분석까지의 진행을 재연한 뒤 발견을 보여 준다. 재연 중에는 띠의 동작과 요약 바의 취소를 숨겨 끝까지 보여 준다.
export function DemoScreen({ result, comparisons }: Pick<DemoData, 'result' | 'comparisons'>) {
  const replay = useReplay(result.notes.length);
  const [intro, setIntro] = useState(false);
  const [ended, setEnded] = useState('');
  // 버튼으로 이동한 경우 첫 그리기 전에 재연을 시작해, 결과가 잠깐 보였다가 사라지지 않게 한다.
  // 진입 표시는 한 번만 읽어 ref에 두고(개발 모드의 효과 재실행에도 유지), 정리할 때 재연 타이머를 멈춘다.
  const introRequested = useRef<boolean>(undefined);
  useLayoutEffect(() => {
    introRequested.current ??= takeDemoIntro();
    if (!introRequested.current) return;
    setIntro(true);
    replay.play(introSteps, () => {
      introRequested.current = false;
      setIntro(false);
    });
    return () => replay.stop();
  }, []);
  const isReading = Boolean(replay.reading || replay.activity);
  return <DiscoveryScreen connected result={intro ? undefined : result} reading={replay.reading} ended={ended} isReading={isReading}
    notice="" activity={replay.activity ?? ''} startEnabled={!isReading} startReason="" analysisConfigured sourceNames={[]}
    onStart={() => {
      setEnded('');
      replay.play(analysisSteps);
    }}
    onCancel={() => {
      replay.stop();
      setEnded('분석을 취소했어요. 예시 발견은 그대로예요.');
    }}
    variant={{ banner: <DemoBanner screen="home" actions={!intro} />, readingActions: !intro, home: '/demo', ask: '/demo/ask', startNote: '예시에서는 미리 받은 분석 결과를 보여 드려요',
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
