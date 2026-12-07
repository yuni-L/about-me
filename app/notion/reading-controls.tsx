import { useEffect, useRef, useState } from 'react';
import { readingActive, readingExclusion } from './reading-contract';
import type { ReadingIssue, ReadingStatus } from './reading-contract';
import type { ConnectionSummary, SourceSummary } from './source';
import type { useNotionConnection } from './use-notion-connection';
import styles from './settings.module.css';

const analysisSetupRequired = '분석 설정이 필요해요';

// 두 화면이 같은 기준으로 분석 시작과 취소를 제어하고 이번 화면에서 본 실행의 종료를 표시한다.
export function useReadingControls({ summary, activity, submitConnectionAction, onStarted }: {
  summary: ConnectionSummary; activity: string;
  submitConnectionAction: ReturnType<typeof useNotionConnection>['submitConnectionAction']; onStarted?: () => void;
}) {
  const busy = Boolean(activity);
  const connected = summary.connection === 'connected';
  const hasPendingSources = summary.sources.some(({ state }) => state === 'pending');
  const reading = summary.reading;
  const isReading = readingActive(reading);
  // 끝난 분석의 취소·실패 문구는 이 화면에서 진행 중 → 취소·실패로 바뀌는 것을 본 실행에만 보여준다.
  // 새로고침하거나 다른 화면에서 다시 들어오면 서버에 남은 지난 실행 상태로는 문구를 띄우지 않는다.
  const [endedOnScreen, setEndedOnScreen] = useState<string>();
  const watchedReading = useRef<{ identifier?: string; active: boolean }>({ active: false });
  useEffect(() => {
    const before = watchedReading.current;
    watchedReading.current = { identifier: reading?.identifier, active: isReading };
    if (isReading) setEndedOnScreen(undefined);
    else if (before.active && before.identifier === reading?.identifier && (reading?.phase === 'cancelled' || reading?.phase === 'failed')) {
      setEndedOnScreen(reading.identifier);
    }
  }, [reading?.identifier, reading?.phase, isReading]);
  const ended = reading && endedOnScreen === reading.identifier ? endedReadingMessage(reading) : '';
  const exclusions = summary.sources.map(sourceExclusion);
  const includedCount = exclusions.filter((issue) => !issue).length;
  const excludedCount = summary.sources.length - includedCount;
  const canStartReading = connected && includedCount > 0 && !hasPendingSources && !busy && !isReading;
  const startReason = readingStartReason({ analysisConfigured: summary.analysisConfigured, excludedCount, canStart: canStartReading });
  const startEnabled = canStartReading && summary.analysisConfigured !== false;
  const sourceNames = summary.sources.map((source, index) => source.title || '독서노트 주소 ' + (index + 1));
  const sourceLabels = summary.sources.map((source, index) => ({ identifier: source.identifier, name: sourceNames[index] }));
  function startReading() {
    void submitConnectionAction({ action: { action: 'start-reading' }, onAccepted: onStarted });
  }
  const cancelReading = (identifier: string) => void submitConnectionAction({ action: { action: 'cancel-reading', identifier } });
  return { busy, connected, hasPendingSources, reading, isReading, ended, exclusions, startEnabled, startReason, sourceNames, sourceLabels, startReading, cancelReading };
}

// 서버가 내려준 제외 사유를 우선하고, 생략된 응답은 같은 공유 규칙으로 계산한다.
function sourceExclusion(source: SourceSummary): ReadingIssue | undefined {
  return 'readingExclusion' in source ? source.readingExclusion : readingExclusion(source);
}

// 분석을 시작할 수 없는 이유. 설정이 없으면 서버도 409로 거절하므로 같은 문구로 먼저 알린다.
function readingStartReason({ analysisConfigured, excludedCount, canStart }: { analysisConfigured?: boolean; excludedCount: number; canStart: boolean }) {
  if (analysisConfigured === false) return analysisSetupRequired;
  if (excludedCount > 0) return '노트를 찾지 못한 주소 ' + excludedCount + '개' + (canStart ? '' : ' · 노트가 모여 있는 표 주소를 넣어 주세요.');
  return '';
}

// 끝난 실행의 실패·취소 문구. 실패했어도 이번에 실제로 읽은 건수가 있으면 함께 알린다.
function endedReadingMessage(reading?: ReadingStatus) {
  if (!reading || (reading.phase !== 'cancelled' && reading.phase !== 'failed')) return '';
  if (reading.phase === 'cancelled') return '분석을 취소했어요. 독서노트 주소는 그대로예요.';
  return (reading.message || '분석을 끝내지 못했어요. 다시 시도해 주세요.') + (reading.read ? ' 이번에 읽은 기록 ' + reading.read + '건.' : '');
}

export type ResultScope = NonNullable<ConnectionSummary['latestScope']>;

// 마지막 결과를 만든 소스와 지금 등록된 소스가 다른지(추가·삭제). 새 분석이 성공할 때까지 이전 결과를 그대로 보여준다.
export function scopeChanged(scope?: ResultScope) {
  return Boolean(scope && (scope.added > 0 || scope.removed > 0));
}

export function startLabel({ hasResult, scopeChanged: changed }: { hasResult: boolean; scopeChanged: boolean }) {
  if (changed) return '새 범위로 분석하기';
  return hasResult ? '다시 분석' : '독서노트 분석하기';
}

// 첫 분석만 주 버튼으로 표시한다. 결과가 있으면 질문이 첫 행동이다.
export function ReadingButton({ reading, isReading, startEnabled, hasResult, scopeChanged: changed = false, onStart, onCancel }: {
  reading?: ReadingStatus; isReading: boolean; startEnabled: boolean; hasResult: boolean; scopeChanged?: boolean;
  onStart: () => void; onCancel: (identifier: string) => void;
}) {
  if (isReading && reading) {
    return <button type="button" className={styles.barButton} disabled={reading.phase === 'cancelling'} onClick={() => onCancel(reading.identifier)}>
      {reading.phase === 'cancelling' ? '취소하는 중' : '취소'}
    </button>;
  }
  return <button className={hasResult ? styles.barButton : styles.barButton + ' ' + styles.primary} type="button" disabled={!startEnabled} onClick={onStart}>
    {startLabel({ hasResult, scopeChanged: changed })}
  </button>;
}
