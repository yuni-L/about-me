'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Discovery, DiscoveryEvidence, ReadingIssue, ReadingResult, ReadingSource, ReadingStatus } from './reading-contract';
import { readingActive, readingExclusion } from './reading-contract';
import type { ConnectionAction, ConnectionSummary, SourceSummary } from './source';
import { maximumSources } from './source';
import type { DiscoveryActions } from './discovery-contract';
import { formatDate, formatMonthDay } from './format';
import { Timeline } from './timeline';
import { useNotionConnection } from './use-notion-connection';
import styles from './settings.module.css';

type SourceAction = Extract<ConnectionAction, { identifier: string }>;

// 주소 종류(보기·표·표가 든 페이지)는 앱이 알아서 처리하고, 화면에는 노트를 찾았는지 결과만 쓴다. Notion 구조 용어는 쓰지 않는다.
// 노트를 찾지 못한 주소(page-list-unverified·tab-required)는 상태 라벨과 한 줄 안내로 알린다.
// 접근 미확인은 행의 상태 표시가 이미 설명하므로 따로 두지 않는다.
const notesNotFound = { label: '노트를 찾지 못했어요', guide: '이 주소에서 독서노트 목록을 찾지 못했어요. 노트가 모여 있는 표를 열고 그 주소를 넣어 주세요.' };
const notFoundIssues = new Set<ReadingIssue>(['page-list-unverified', 'tab-required']);
// 결과 범위 안내에서 주소 이름 뒤에 붙는 짧은 사유.
const resultIssueCopy: Partial<Record<ReadingIssue, string>> = {
  'page-list-unverified': '독서노트 목록을 찾지 못했어요.',
  'tab-required': '독서노트 목록을 찾지 못했어요.',
  'access-unconfirmed': '접근을 확인하지 못해 분석에서 빠졌어요.',
  'list-incomplete': '목록을 끝까지 읽지 못했어요.',
  'body-incomplete': '일부 노트 본문을 끝까지 읽지 못했어요.',
  'rate-limited': 'Notion 요청 한도에 걸려 일부만 읽었어요.',
};
const tableChoiceCopy = { label: '읽을 표를 골라 주세요', guide: '이 주소에 표가 여러 개 있어요. 읽을 표를 골라 주세요.' };
const notesCopy = {
  // 읽을 수 있고 아직 분석 전인 상태. 진행 중처럼 읽히지 않게 다음 행동(분석)을 함께 쓴다.
  beforeReading: '분석할 준비가 됐어요. 분석하면 노트를 읽어요.',
  afterReading: (count: number) => '노트 ' + count + '개를 읽을 수 있어요',
};
const analysisSetupRequired = '분석 설정이 필요해요';
const removedSourceNote = '삭제한 독서노트 주소의 노트가 포함돼 있어요';
const readingInProgressOnHome = '분석이 진행 중이에요. 진행 상황과 취소는 발견 화면에서 볼 수 있어요.';

const sourceStates = {
  pending: '확인 대기',
  readable: '접근 확인',
  unavailable: '접근 불가 · 권한 확인',
  error: '확인 실패 · 다시 시도',
};

// 홈('/')은 분석 결과가 있으면 발견 화면만, 없으면 소스 관리 화면을 보여준다. '/sources'는 항상 소스 관리 화면이다.
export function NotionSettings({ initialSummary, view = 'home' }: { initialSummary?: ConnectionSummary; view?: 'home' | 'sources' } = {}) {
  const { summary, activity, notice, submitConnectionAction } = useNotionConnection(initialSummary);
  const router = useRouter();
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);

  // 성공할 때만 주소를 비운다. 요청이 끝나면 다음 주소를 입력하거나 수정할 수 있도록 포커스를 돌려준다.
  function addSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim()) return;
    void submitConnectionAction({
      action: { action: 'add', address: draft },
      onAccepted: () => setDraft(''),
      onSettled: () => requestAnimationFrame(() => input.current?.focus()),
    });
  }

  const busy = Boolean(activity);
  const connected = summary.connection === 'connected';
  const { hasPendingSources, accessibleCount, confirmationFinished, confirmationSummary, hasAccessDenial, hasTemporaryFailure } = summarizeSourceChecks(summary);
  // 오류가 있으면 경고 영역에서만 읽고, 평소에는 진행 상태와 확인 결과를 한 상태 영역에서 읽는다.
  const announcement = notice ? '' : activity || confirmationSummary || (connected ? 'Notion 연결됨' : '');

  const connectionExpired = summary.connection === 'expired';
  const hasSources = summary.sources.length > 0;
  const connectIsPrimary = !connected && (hasSources || connectionExpired);
  const sourceNames = summary.sources.map((source, index) => source.title || '독서노트 주소 ' + (index + 1));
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
  const latest = summary.latestReading;
  const canStartReading = connected && includedCount > 0 && !hasPendingSources && !busy && !isReading;
  const startReason = readingStartReason({ analysisConfigured: summary.analysisConfigured, excludedCount, canStart: canStartReading });
  const startEnabled = canStartReading && summary.analysisConfigured !== false;

  // 소스 관리에서 분석을 시작하거나 그 화면에서 분석이 끝나면 홈 요약 바에서 보도록 이동한다.
  // 시작 응답과 완료 감지가 같은 렌더에 겹쳐도 이 화면에서는 한 번만 이동한다.
  const movedHome = useRef(false);
  const goHome = useCallback(() => {
    if (view !== 'sources' || movedHome.current) return;
    movedHome.current = true;
    router.push('/');
  }, [router, view]);
  const previousPhase = useRef(reading?.phase);
  useEffect(() => {
    const before = previousPhase.current;
    previousPhase.current = reading?.phase;
    if (before && before !== 'completed' && reading?.phase === 'completed') goHome();
  }, [reading?.phase, goHome]);

  function startReading() {
    void submitConnectionAction({ action: { action: 'start-reading' }, onAccepted: goHome });
  }
  const cancelReading = (identifier: string) => void submitConnectionAction({ action: { action: 'cancel-reading', identifier } });
  // 소스 관리에서 시작한 Notion 승인은 승인 뒤 소스 관리로 돌아오게 한다. 홈은 기본 복귀 위치라 보내지 않는다.
  const returnTo = view === 'sources' ? { returnPath: '/sources' as const } : {};
  const sourceLabels = summary.sources.map((source, index) => ({ identifier: source.identifier, name: sourceNames[index] }));

  // 홈은 연결과 분석 상태에 맞는 행동을 보여준다. 노트 종이는 '/sources'에서만 보여준다.
  if (view === 'home') {
    return <DiscoveryScreen connected={connected} result={latest} discoveryActions={summary.discoveryActions} scope={summary.latestScope} reading={reading} ended={ended} isReading={connected && isReading} notice={notice} activity={activity}
      startEnabled={startEnabled} startReason={startReason} analysisConfigured={summary.analysisConfigured} sourceNames={sourceLabels}
      onStart={startReading} onCancel={cancelReading} />;
  }

  return <div className={styles.settingsHome}>
    <header className={styles.header}>
      <Link className={styles.wordmark} href="/">about-me</Link>
      <Link className={styles.backLink} href="/">← 발견으로</Link>
    </header>
    <main className={styles.layout}>
      <div className={styles.introduction}>
        <h1>연결한 독서노트</h1>
        <p className={styles.introDescription}>독서노트가 모여 있는 Notion 주소를 하나씩 추가하세요.</p>
        <div className={styles.connectionStatus}>
          <span className={styles.connectionLabel}>Notion</span>
          <span className={styles.connectionValue} data-status={summary.connection}>
            <StatusMark tone={connected ? 'success' : connectionExpired ? 'warning' : 'off'} />
            {connected ? '연결됨' : connectionExpired ? '연결 만료' : '연결 전'}
          </span>
        </div>
      </div>

      <section className={styles.notebook} aria-labelledby="source-heading">
        <h2 id="source-heading" className={styles.screenReaderOnly}>독서노트 추가</h2>
        <div className={styles.notebookSection}>
          {notice && <p className={styles.notice} role="alert">{notice}</p>}
          <form className={styles.form} onSubmit={addSource}>
            <label htmlFor="notion-address">독서노트 주소</label>
            <div className={styles.controls}>
              <input ref={input} id="notion-address" type="url" inputMode="url" autoComplete="off" maxLength={2048}
                placeholder="Notion 링크 붙여넣기" disabled={busy || isReading || summary.sources.length >= maximumSources}
                value={draft} onChange={(event) => setDraft(event.target.value)} />
              <button className={connectIsPrimary ? undefined : styles.primary}
                disabled={busy || isReading || !draft.trim() || summary.sources.length >= maximumSources}>주소 추가</button>
            </div>
          </form>
          <p className={styles.activity}>{activity}</p>
          <p className={styles.screenReaderOnly} role="status">{announcement}</p>
        </div>

        <div className={styles.notebookSection}>
          <div className={styles.listHeader}>
            <h3>추가한 주소</h3>
            <span className={styles.sourceCount}>{summary.sources.length} / {maximumSources}</span>
          </div>
          {confirmationSummary && <p className={styles.summary} data-warning={accessibleCount !== summary.sources.length}>
            <StatusMark tone={accessibleCount === summary.sources.length ? 'success' : 'warning'} />{confirmationSummary}
          </p>}
          {!hasSources ? <div className={styles.emptySources}><p>추가한 주소가 없어요.</p></div> : <>
            <ul className={styles.sources}>
              {summary.sources.map((source, index) => {
                const name = sourceNames[index];
                const duplicatePosition = sourceNames.indexOf(name) !== sourceNames.lastIndexOf(name) ? index + 1 : undefined;
                return <SourceRow key={source.identifier} source={source} name={name} duplicatePosition={duplicatePosition} busy={busy || isReading}
                  canRecover={connected} exclusion={exclusions[index]}
                  readSource={latest?.sources.find((item) => item.identifier === source.identifier)}
                  onAction={(action) => void submitConnectionAction({ action: action.action === 'reauthorize' ? { ...action, ...returnTo } : action })} />;
              })}
            </ul>
            {confirmationFinished && accessibleCount === 0 && <p className={styles.notice}>
              접근을 확인한 독서노트 주소가 없어요.{hasTemporaryFailure && ' 일시 오류가 난 주소는 ‘다시 확인’을 눌러 주세요.'}
              {hasAccessDenial && ' 권한이 부족한 주소는 ‘Notion 다시 승인’을 눌러 주세요.'}
            </p>}
            {connected && hasPendingSources && !busy && <button type="button" onClick={() => void submitConnectionAction({
              action: { action: 'verify-pending' },
            })}>대기 중인 주소 확인</button>}
          </>}
        </div>

        {!connected && <div className={styles.connectionAction} data-primary={connectIsPrimary}>
          {connectionExpired && <p className={styles.description}>Notion 연결이 만료됐어요. 다시 연결해 주세요.</p>}
          <button className={connectIsPrimary ? styles.primary : undefined} type="button" disabled={busy}
            onClick={() => void submitConnectionAction({ action: { action: 'connect', ...returnTo } })}>
            {connectionExpired ? 'Notion 다시 연결' : hasSources ? 'Notion 연결하고 확인' : 'Notion 연결'}
          </button>
        </div>}
        {connected && hasSources && <ReadingPanel ended={ended} hasResult={Boolean(latest)} scopeChanged={scopeChanged(summary.latestScope)} isReading={isReading}
          startEnabled={startEnabled} startReason={startReason} onStart={startReading} />}
      </section>
    </main>
  </div>;
}

// 목록의 대기 항목이 모두 확인된 뒤 성공 개수와 실패 유형을 요약한다.
function summarizeSourceChecks(summary: ConnectionSummary) {
  const hasPendingSources = summary.sources.some(({ state }) => state === 'pending');
  const accessibleCount = summary.sources.filter(({ state }) => state === 'readable').length;
  const confirmationFinished = summary.connection === 'connected' && summary.sources.length > 0 && !hasPendingSources;
  const confirmationSummary = confirmationFinished
    ? (accessibleCount === summary.sources.length
        ? '독서노트 주소 ' + summary.sources.length + '개 모두 접근 확인'
        : summary.sources.length + '개 중 ' + accessibleCount + '개 접근 확인')
    : '';
  const hasAccessDenial = summary.sources.some(({ state }) => state === 'unavailable');
  const hasTemporaryFailure = summary.sources.some(({ state }) => state === 'error');
  return { hasPendingSources, accessibleCount, confirmationFinished, confirmationSummary, hasAccessDenial, hasTemporaryFailure };
}

// 행마다 접근 결과와 복구 행동을 표시한다. 권한 거절은 재승인, 일시 오류는 다시 확인으로 연결한다.
function SourceRow({ source, name, duplicatePosition, busy, canRecover, exclusion, readSource, onAction }: {
  source: SourceSummary; name: string; duplicatePosition?: number; busy: boolean; canRecover: boolean;
  exclusion?: ReadingIssue; readSource?: ReadingSource; onAction: (action: SourceAction) => void;
}) {
  const isFailure = source.state === 'unavailable' || source.state === 'error';
  // 표가 여럿인 페이지는 사용자가 고르기 전까지 '노트를 찾지 못함'이 아니라 고를 차례로 보여준다.
  const choosing = source.state === 'readable' && Boolean(source.tableChoices?.length) && !source.tableChoices?.some(({ selected }) => selected);
  const notFound = !source.tableChoices?.length && source.state === 'readable' && exclusion !== undefined && notFoundIssues.has(exclusion);
  // 같은 표의 다른 보기 주소는 페이지 ID가 같으므로 보기 ID의 끝자리로 구분한다.
  const viewIdentifier = source.isViewLink ? new URLSearchParams(source.address.split('?')[1]).get('v') : null;
  const displayAddress = source.address.replace(/^https:\/\/www\.notion\.so\/[a-f\d]{28}([a-f\d]{4})(?:\?.*)?$/i, 'notion.so/…$1')
    + (viewIdentifier ? ' · …' + viewIdentifier.slice(-4) : '');
  // 동명 소스는 주소 끝자리도 같을 수 있어 버튼의 접근성 이름에 목록 순서를 붙인다.
  const actionContext = duplicatePosition === undefined ? '' : ' · ' + displayAddress + ' · 주소 ' + duplicatePosition;
  return <li className={styles.source} data-failure={isFailure}>
    <div className={styles.sourceIdentity}>
      <h4>{name}</h4>
      <p className={styles.address} title={source.address}>
        <span aria-hidden="true">{displayAddress}</span>
        <span className={styles.screenReaderOnly}>{source.address}</span>
      </p>
    </div>
    {/* 열 수는 있지만 노트를 찾지 못한 주소는 성공·경고가 아닌 중립 상태로 보여준다. */}
    <span className={styles.sourceStatus} data-source-state={notFound ? 'excluded' : choosing ? 'pending' : source.state}>
      <StatusMark tone={notFound ? 'off' : choosing ? 'pending' : source.state === 'readable' ? 'success' : isFailure ? 'warning' : 'pending'} />
      <span>{notFound ? notesNotFound.label : choosing ? tableChoiceCopy.label : sourceStates[source.state]}</span>
    </span>
    {source.state === 'unavailable' && <p className={styles.reason}>현재 승인한 워크스페이스에서 열 수 없어요. Notion에서 주소와 접근 권한을 확인해 주세요.</p>}
    {source.state === 'error' && <p className={styles.reason}>Notion 응답에서 접근 여부를 확인하지 못했어요. 다시 확인해 주세요.</p>}
    <SourceReadingNote source={source} exclusion={exclusion} readSource={readSource} />
    {source.state === 'readable' && source.tableChoices?.length ? <TableChooser key={source.tableChoices.map(({ selected }) => Number(selected)).join('')}
      name={name} choices={source.tableChoices} busy={busy}
      onSave={(tables) => onAction({ action: 'select-tables', identifier: source.identifier, tables })} /> : null}
    <div className={styles.actions}>
      {canRecover && isFailure && (source.state === 'unavailable'
        ? <button className={styles.recover} type="button" disabled={busy} aria-label={name + ' Notion 다시 승인' + actionContext} onClick={() => onAction({ action: 'reauthorize', identifier: source.identifier })}>Notion 다시 승인</button>
        : <button className={styles.recover} type="button" disabled={busy} aria-label={name + ' 다시 확인' + actionContext} onClick={() => onAction({ action: 'retry', identifier: source.identifier })}>다시 확인</button>)}
      <button className={styles.remove} type="button" disabled={busy} aria-label={name + ' 제거' + actionContext} onClick={() => onAction({ action: 'remove', identifier: source.identifier })}>제거</button>
    </div>
  </li>;
}

// 서버가 내려준 제외 사유를 우선하고, 생략된 응답은 같은 공유 규칙으로 계산한다.
function sourceExclusion(source: SourceSummary): ReadingIssue | undefined {
  return 'readingExclusion' in source ? source.readingExclusion : readingExclusion(source);
}

// 행 아래 한 줄: 노트를 찾지 못한 이유, 또는 읽을 수 있는 노트 수(분석 전에는 찾는 중).
function SourceReadingNote({ source, exclusion, readSource }: { source: SourceSummary; exclusion?: ReadingIssue; readSource?: ReadingSource }) {
  if (source.state !== 'readable') return null;
  if (source.tableChoices?.length && !source.tableChoices.some(({ selected }) => selected)) return <p className={styles.readingNote}>{tableChoiceCopy.guide}</p>;
  if (exclusion && notFoundIssues.has(exclusion)) return <p className={styles.readingNote}>{notesNotFound.guide}</p>;
  if (exclusion) return null;
  // 페이지 안 표를 골랐거나 자동으로 정했으면 어떤 표인지 앞에 붙인다.
  const tables = source.readingTables?.length ? source.readingTables.map((title) => '「' + title + '」').join(', ') + ' · ' : '';
  return <p className={styles.readingNote}>{tables + (readSource ? notesCopy.afterReading(readSource.listed) : notesCopy.beforeReading)}</p>;
}

// 페이지 안 표가 여럿일 때 읽을 표를 고른다. 표 이름은 사용자가 지은 것이라 그대로 보여주고, 여러 개를 고를 수 있다.
function TableChooser({ name, choices, busy, onSave }: {
  name: string; choices: NonNullable<SourceSummary['tableChoices']>; busy: boolean; onSave: (tables: number[]) => void;
}) {
  const [checked, setChecked] = useState(() => choices.flatMap(({ selected }, index) => selected ? [index] : []));
  const saved = choices.flatMap(({ selected }, index) => selected ? [index] : []);
  const changed = checked.length !== saved.length || checked.some((index) => !saved.includes(index));
  return <fieldset className={styles.tableChoices}>
    <legend className={styles.screenReaderOnly}>{name} 읽을 표</legend>
    {choices.map((choice, index) => <label key={index}>
      <input type="checkbox" checked={checked.includes(index)} disabled={busy}
        onChange={(event) => setChecked((current) => event.target.checked ? [...current, index].sort((left, right) => left - right) : current.filter((item) => item !== index))} />
      {choice.title || '이름 없는 표 ' + (index + 1)}
    </label>)}
    <button type="button" disabled={busy || !checked.length || !changed} onClick={() => onSave(checked)}>
      {saved.length ? '고른 표 바꾸기' : '이 표 읽기'}
    </button>
  </fieldset>;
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

type ResultScope = NonNullable<ConnectionSummary['latestScope']>;

// 마지막 결과를 만든 소스와 지금 등록된 소스가 다른지(추가·삭제). 새 분석이 성공할 때까지 이전 결과를 그대로 보여준다.
function scopeChanged(scope?: ResultScope) {
  return Boolean(scope && (scope.added > 0 || scope.removed > 0));
}

function startLabel({ hasResult, scopeChanged: changed }: { hasResult: boolean; scopeChanged: boolean }) {
  if (changed) return '새 범위로 분석하기';
  return hasResult ? '다시 분석' : '독서노트 분석하기';
}

// 소스 화면의 분석 시작 행동. 진행·취소와 결과 요약은 홈 요약 바에서만 보여주고, 여기서는 진행 중이면 시작만 잠근다.
function ReadingPanel({ ended, hasResult, scopeChanged: changed, isReading, startEnabled, startReason, onStart }: {
  ended: string; hasResult: boolean; scopeChanged: boolean; isReading: boolean; startEnabled: boolean; startReason: string;
  onStart: () => void;
}) {
  return <>
    {ended && <p className={styles.notice} role="alert">{ended}</p>}
    <div className={styles.connectionAction} data-primary="true">
      <p className={styles.description}>{isReading ? readingInProgressOnHome : startReason}</p>
      <button className={styles.primary} type="button" disabled={isReading || !startEnabled} onClick={onStart}>
        {startLabel({ hasResult, scopeChanged: changed })}
      </button>
    </div>
  </>;
}

// 첫 분석만 주 버튼으로 표시한다. 결과가 있으면 질문이 첫 행동이다.
function ReadingButton({ reading, isReading, startEnabled, hasResult, scopeChanged: changed = false, onStart, onCancel }: {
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


// 새 결과는 findings 목록, 이전 결과는 finding 한 장으로 저장돼 있어 둘 다 읽는다.
function discoveriesOf(result: ReadingResult): Discovery[] {
  return result.findings ?? (result.finding ? [result.finding] : []);
}

// 분석 결과가 있을 때의 홈. 요약 바(분석 범위·시각과 다시 분석·소스 관리), 범위 안내 한 번, 발견 목록 순서로 보여준다.
// 분석 진행·실패·취소는 요약 바 자리에서 한 줄로 알리고, 새 결과로 바뀌기 전까지 마지막 발견을 유지한다.
function DiscoveryScreen({ connected, result, discoveryActions, scope, reading, ended, isReading, notice, activity, startEnabled, startReason, analysisConfigured, sourceNames, onStart, onCancel }: {
  connected: boolean; result?: ReadingResult; discoveryActions?: Record<string, DiscoveryActions>; scope?: ResultScope; reading?: ReadingStatus; ended: string; isReading: boolean; notice: string; activity: string;
  startEnabled: boolean; startReason: string; analysisConfigured?: boolean; sourceNames: Array<{ identifier: string; name: string }>;
  onStart: () => void; onCancel: (identifier: string) => void;
}) {
  const status = reading && isReading ? readingProgress(reading) : activity;
  const alert = notice || ended;
  const reasons = (result?.sources ?? []).flatMap((source) => source.issues
    .filter((issue) => resultIssueCopy[issue])
    .map((issue) => (sourceNames.find((item) => item.identifier === source.identifier)?.name ?? '독서노트 주소') + ': ' + resultIssueCopy[issue]));
  const partial = Boolean(result && (result.partial || reasons.length > 0));
  const discoveries = result ? discoveriesOf(result) : [];
  // 결과가 없을 때는 진행 중이거나 첫 실패·취소 메시지가 있을 때만 요약 바 자리를 쓴다.
  const showBar = Boolean(result || isReading || alert);
  return <div className={styles.settingsHome}>
    <header className={styles.header}><Link className={styles.wordmark} href="/">about-me</Link></header>
    <main className={styles.discoveryHome} aria-labelledby="discovery-heading">
      <h1 id="discovery-heading" className={styles.discoveryTitle}>독서노트에서 찾은 발견</h1>
      {showBar && <div className={styles.summaryBar}>
        <div className={styles.summaryText}>
          {alert ? <p className={styles.summaryAlert} role="alert">{alert}</p>
            : <p>{status || (result ? resultSummary({ result, scope }) : '')}</p>}
          {result && !isReading && !alert && !startEnabled && startReason && <p className={styles.summaryReason}>{startReason}</p>}
        </div>
        <div className={styles.summaryActions}>
          {result && <Link className={styles.barLink + ' ' + styles.primaryLink} href="/ask">독서노트에 질문하기</Link>}
          {(result || isReading) && <ReadingButton reading={reading} isReading={isReading} startEnabled={startEnabled} hasResult={Boolean(result)}
            scopeChanged={scopeChanged(scope)} onStart={onStart} onCancel={onCancel} />}
          {(result || isReading) && <Link className={styles.barLink} href="/sources">독서노트 관리</Link>}
        </div>
        <p className={styles.screenReaderOnly} role="status">{alert ? '' : status}</p>
      </div>}
      {partial && <details className={styles.scopeNotice}>
        <summary>일부 노트는 읽지 못했어요 <span className={styles.scopeMore}>자세히</span></summary>
        <ul>
          {reasons.map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
      </details>}
      {result && (discoveries.length ? <DiscoveryContent result={result} discoveries={discoveries} actions={discoveryActions} removedSources={scope?.removedSourceIdentifiers ?? []} />
        : analysisConfigured !== false && <p className={styles.discoveryEmpty}>근거가 충분한 발견을 찾지 못했어요.</p>)}
      {!result && !isReading && <div className={styles.emptyHome}>
        <p>{connected ? '아직 발견이 없어요. 독서노트를 분석하면 관심사와 생각의 흐름을 찾아 드려요.'
          : '아직 발견이 없어요. 독서노트를 연결하면 관심사와 생각의 흐름을 찾아 드려요.'}</p>
        {connected && !startEnabled && startReason && <p className={styles.summaryReason}>{startReason}</p>}
        <div className={styles.summaryActions}>
          {connected ? <>
            <ReadingButton isReading={false} hasResult={false} startEnabled={startEnabled} onStart={onStart} onCancel={onCancel} />
            <Link className={styles.barLink} href="/sources">독서노트 관리</Link>
          </> : <Link className={styles.barLink + ' ' + styles.primaryLink} href="/sources">독서노트 연결하기</Link>}
        </div>
      </div>}
    </main>
  </div>;
}

// 요약 바의 기본 문구. 결과 뒤에 새 주소가 추가됐으면 아직 분석하지 않은 범위가 있음을 먼저 알린다.
function resultSummary({ result, scope }: { result: ReadingResult; scope?: ResultScope }) {
  if (scope && scope.added > 0) return '새 주소 ' + scope.added + '개는 아직 분석 전이에요 · 독서노트 주소 ' + scope.analyzedSourceCount + '개로 분석한 결과예요';
  return '노트 ' + result.notes.length + '건으로 분석 · ' + formatMonthDay(result.finishedAt);
}

// 반복 관심사(근거 노트 수)와 생각의 흐름(날짜가 확인된 감상)을 나눠 보여준다. 원문 링크는 실제로 읽은 노트 주소만 쓴다.
// 결과 뒤에 출처가 모두 삭제된 근거 노트가 하나라도 있는 발견에는 그 사실을 표시한다.
function DiscoveryContent({ result, discoveries, removedSources, actions }: {
  result: ReadingResult; discoveries: Discovery[]; removedSources: string[]; actions?: Record<string, DiscoveryActions>;
}) {
  const notesById = new Map(result.notes.map((note) => [note.identifier, note]));
  const removed = new Set(removedSources);
  const withNotes = discoveries.map((discovery) => {
    const seen = new Set<string>();
    const evidence = discovery.evidence.flatMap((item) => {
      const note = notesById.get(item.noteId);
      if (!note || seen.has(item.noteId)) return [];
      seen.add(item.noteId);
      // 지금도 등록된 다른 소스에 속한 노트는 그대로 유효하므로, 모든 출처가 삭제된 노트만 삭제 표시 대상으로 본다.
      return [{ ...item, date: item.date ?? (note.dateEvidence ? note.date ?? undefined : undefined), address: note.address,
        fromRemoved: note.sourceIdentifiers.length > 0 && note.sourceIdentifiers.every((source) => removed.has(source)) }];
    });
    const availability = discovery.discoveryId && actions?.[discovery.discoveryId];
    const evidenceCount = availability ? availability.evidenceCount : evidence.length;
    return { ...discovery, evidence, evidenceCount, includesRemoved: evidence.some((item) => item.fromRemoved) };
  }).filter((discovery) => discovery.evidence.length > 0);
  const interests = withNotes.filter((discovery) => discovery.kind === 'interest');
  const shifts = withNotes.filter((discovery) => discovery.kind === 'shift');
  if (!interests.length && !shifts.length) return <p className={styles.discoveryEmpty}>근거가 충분한 발견을 찾지 못했어요.</p>;
  const largest = Math.max(1, ...interests.map((discovery) => discovery.evidenceCount));
  return <div className={styles.discoveryGrid}>
      {interests.length > 0 && <section className={styles.discoveryBlock} aria-labelledby="interest-heading">
        <h2 id="interest-heading">반복 관심사</h2>
        <ul className={styles.interestList}>
          {interests.map((discovery, index) => <li key={index + ':' + discovery.title}>
            <details className={styles.interest}>
              <summary>
                <span className={styles.interestTitle}>{discovery.title}</span>
                <span className={styles.interestCount}>근거 노트 {discovery.evidenceCount}개</span>
                <span className={styles.interestBar} aria-hidden="true">
                  <span style={{ width: (discovery.evidenceCount / largest) * 100 + '%' }} />
                </span>
                {discovery.includesRemoved && <span className={styles.removedNote}>{removedSourceNote}</span>}
              </summary>
              <p className={styles.findingSummary}>{discovery.summary}</p>
              <EvidenceList evidence={discovery.evidence} label={discovery.title + ' 근거 기록'} />
              <DiscoveryCardActions discoveryId={discovery.discoveryId} actions={actions} />
            </details>
          </li>)}
        </ul>
      </section>}
      {shifts.length > 0 && <section className={styles.discoveryBlock} aria-labelledby="shift-heading">
        <h2 id="shift-heading">생각의 흐름</h2>
        {shifts.map((discovery, index) => <article key={index + ':' + discovery.title} className={styles.shift}>
          <h3>{discovery.title}</h3>
          {discovery.includesRemoved && <p className={styles.removedNote}>{removedSourceNote}</p>}
          <p className={styles.findingSummary}>{discovery.summary}</p>
          <EvidenceList evidence={discovery.evidence} label={discovery.title + ' 시점별 기록'} timeline />
          <DiscoveryCardActions discoveryId={discovery.discoveryId} actions={actions} />
        </article>)}
      </section>}
    </div>;
}

// 현재 연결 범위를 검증할 수 있는 발견만 이어 묻기와 비교로 연결한다.
function DiscoveryCardActions({ discoveryId, actions }: { discoveryId?: string; actions?: Record<string, DiscoveryActions> }) {
  const availability = discoveryId ? actions?.[discoveryId] : undefined;
  if (!discoveryId || !availability?.followUp) return null;
  return <div className={styles.summaryActions}>
    <Link href={'/ask?discovery=' + discoveryId} className={styles.barLink}>이 발견에 이어 묻기</Link>
    {availability.compare && <Link href={'/compare/' + discoveryId} className={styles.barLink}>근거 기록 비교하기</Link>}
  </div>;
}

function EvidenceList({ evidence, label, timeline = false }: {
  evidence: Array<DiscoveryEvidence & { address: string }>; label: string; timeline?: boolean;
}) {
  const link = (item: DiscoveryEvidence & { address: string }, index: number) => item.address.startsWith('https://')
    ? <a href={item.address} target="_blank" rel="noopener noreferrer">근거 {index + 1} 원문 열기</a>
    : <span>근거 {index + 1}</span>;
  if (timeline) {
    return <Timeline label={label} items={evidence.map((item, index) => {
      const date = item.date ? formatDate(item.date) : '날짜 미상';
      return {
        key: item.noteId,
        date: item.date,
        preview: item.quote ? <q>{item.quote}</q> : '확인된 인용이 없어요',
        content: <>
          {item.quote && <q>{item.quote}</q>}
          {item.address.startsWith('https://')
            ? <a href={item.address} target="_blank" rel="noopener noreferrer">{date} 원문 열기</a>
            : <span>근거 {index + 1}</span>}
        </>,
      };
    })} />;
  }
  return <ol className={styles.findingEvidence} aria-label={label}>
    {evidence.map((item, index) => <li key={item.noteId}>
      <span className={styles.findingDate}>{item.date ? formatDate(item.date) : '날짜 미상'}</span>
      {item.quote && <q>{item.quote}</q>}
      {link(item, index)}
    </li>)}
  </ol>;
}

function readingProgress(reading: ReadingStatus) {
  if (reading.phase === 'cancelling') return '분석을 취소하는 중이에요.';
  if (reading.phase === 'list') return '목록 읽기 · ' + reading.listed + '건';
  // 분석 단계에는 실제로 본문을 읽은 건수를 보여준다. 이전 서버 응답처럼 read가 없으면 목록 건수로 대신한다.
  if (reading.phase === 'analyzing') return '발견 만드는 중 · 기록 ' + (reading.read ?? reading.total) + '건';
  return '본문 읽기 · ' + reading.processed + ' / ' + reading.total;
}

function StatusMark({ tone }: { tone: 'success' | 'warning' | 'pending' | 'off' }) {
  return <span className={styles.statusIcon} data-tone={tone} aria-hidden="true">
    {tone === 'success' ? '✓' : tone === 'warning' ? '!' : ''}
  </span>;
}
