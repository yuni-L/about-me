'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ComparisonAnswer } from './ask-answer';
import type { CompareResponse, DiscoveryContext } from './discovery-contract';
import { questionConnectionHeader } from './question-contract';
import styles from './settings.module.css';
import { appPath } from './base-path';

type ComparisonState =
  | { phase: 'loading' | 'cancelled' }
  | { phase: 'failed'; message: string; unavailable?: boolean }
  | { phase: 'complete'; answer: Extract<CompareResponse, { answer: unknown }>['answer'] };

// 현재 비교 화면에서 시작한 요청만 사용하고 이탈하거나 취소하면 늦게 온 응답을 버린다.
export function ComparisonScreen({ discovery, connection }: { discovery?: DiscoveryContext; connection?: string }) {
  const [state, setState] = useState<ComparisonState>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const active = useRef<AbortController | null>(null);
  const discoveryId = discovery?.discoveryId;

  useEffect(() => {
    if (!discoveryId) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    async function load() {
      try {
        const response = await fetch(appPath('/api/notion/compare/' + discoveryId), {
          method: 'POST',
          headers: connection ? { [questionConnectionHeader]: connection } : undefined,
          signal,
          cache: 'no-store',
        });
        const result: CompareResponse = await response.json();
        if (signal.aborted) return;
        if (!response.ok || !('answer' in result)) {
          setState({
            phase: 'failed',
            message: 'message' in result ? result.message : '기록을 비교하지 못했어요.',
            unavailable: 'message' in result && (result.connectionInvalidated || result.discoveryUnavailable),
          });
          return;
        }
        setState({ phase: 'complete', answer: result.answer });
      } catch {
        if (!signal.aborted) setState({ phase: 'failed', message: '기록을 비교하지 못했어요. 다시 시도해 주세요.' });
      }
    }
    // 개발 환경에서 같은 화면의 첫 효과가 다시 실행될 때 취소된 요청은 보내지 않는다.
    queueMicrotask(() => { if (!signal.aborted) void load(); });
    return () => controller.abort();
  }, [attempt, connection, discoveryId]);

  return <div className={styles.settingsHome}>
    <header className={styles.header}>
      <Link href="/" className={styles.wordmark}>about-me</Link>
      <Link href="/" className={styles.backLink}>← 발견으로</Link>
    </header>
    <main className={styles.discoveryHome} aria-labelledby="compare-heading">
      <h1 id="compare-heading" className={styles.discoveryTitle}>근거 기록 비교</h1>
      {discovery ? <>
        <p className={styles.askScope}>{discovery.title}</p>
        {state.phase === 'loading' && <div className={styles.summaryBar}>
          <p role="status">두 시점의 기록을 다시 읽고 있어요.</p>
          <button type="button" className={styles.barButton} onClick={() => {
            active.current?.abort();
            setState({ phase: 'cancelled' });
          }}>취소</button>
        </div>}
        {(state.phase === 'cancelled' || state.phase === 'failed') && <div className={styles.summaryBar}>
          <p role="status">{state.phase === 'failed' ? state.message : '기록 비교를 취소했어요.'}</p>
          {state.phase === 'failed' && state.unavailable
            ? <Link href="/" className={styles.barLink}>발견으로 돌아가기</Link>
            : <button type="button" className={styles.barButton} onClick={() => {
                setState({ phase: 'loading' });
                setAttempt((current) => current + 1);
              }}>다시 비교하기</button>}
        </div>}
        {state.phase === 'complete' && <ComparisonAnswer answer={state.answer}
          notes={new Map(state.answer.notes.map((note) => [note.id, note]))} />}
      </> : <div className={styles.emptyHome}>
        <p>현재 발견에서 비교할 수 있는 두 시점을 찾지 못했어요.</p>
        <Link href="/" className={styles.barLink + ' ' + styles.primaryLink}>발견으로 돌아가기</Link>
      </div>}
    </main>
  </div>;
}
