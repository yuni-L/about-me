'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { Discovery, DiscoveryEvidence, ReadingIssue, ReadingResult, ReadingSource, ReadingStatus } from './reading-contract';
import { readingActive, readingExclusion } from './reading-contract';
import type { ConnectionAction, ConnectionSummary, SourceSummary } from './source';
import { maximumSources } from './source';
import { useNotionConnection } from './use-notion-connection';
import styles from './settings.module.css';

type SourceAction = Extract<ConnectionAction, { identifier: string }>;

// 이번 빌드는 저장된 탭(view 모드)만 끝까지 읽을 수 있다. 행 아래 한 줄로 빠지는 이유를 알린다.
// 일반 페이지 문구는 PM 지정 문구 그대로, 원본 데이터베이스 문구는 탭 주소만 읽는 이유를 밝힌다.
// 접근 미확인은 행의 상태 표시가 이미 설명하므로 따로 두지 않는다.
const exclusionCopy: Partial<Record<ReadingIssue, string>> = {
  'page-list-unverified': '이 페이지는 아직 분석할 수 없어요. 노트가 모인 표(데이터베이스) 주소를 넣어 주세요.',
  'tab-required': '표 전체 주소는 아직 분석할 수 없어요. 표 위쪽 탭을 하나 연 뒤 그 주소를 넣어 주세요.',
};
// 결과 범위 안내에서 소스 이름 뒤에 붙는 짧은 사유.
const resultIssueCopy: Partial<Record<ReadingIssue, string>> = {
  'page-list-unverified': '일반 페이지라 분석에서 빠졌어요.',
  'tab-required': '탭 주소가 아니라 분석에서 빠졌어요.',
  'access-unconfirmed': '접근을 확인하지 못해 분석에서 빠졌어요.',
  'list-incomplete': '목록을 끝까지 읽지 못했어요.',
  'body-incomplete': '일부 노트 본문을 끝까지 읽지 못했어요.',
  'rate-limited': 'Notion 요청 한도에 걸려 일부만 읽었어요.',
};
const tabCopy = {
  beforeReading: '탭 주소예요. 이 탭에 보이는 노트만 읽어요.',
  afterReading: (count: number) => '이 탭에 보이는 노트 ' + count + '개를 읽어요.',
  scopeUnverified: '탭 필터가 적용됐는지 확인하지 못했어요.',
};
const readingOnlyTabs = '지금은 탭 주소만 분석할 수 있어요.';
const analysisSetupRequired = '분석 설정이 필요해요';

const sourceStates = {
  pending: '확인 대기',
  readable: '접근 확인',
  unavailable: '접근 불가 · 권한 확인',
  error: '확인 실패 · 다시 시도',
};

// 계정 연결 여부와 각 주소의 접근 확인 결과를 별도로 보여준다.
export function NotionSettings({ initialSummary }: { initialSummary?: ConnectionSummary } = {}) {
  const { summary, activity, notice, submitConnectionAction } = useNotionConnection(initialSummary);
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
  const sourceNames = summary.sources.map((source, index) => source.title || '소스 ' + (index + 1));
  const reading = summary.reading;
  const isReading = readingActive(reading);
  const exclusions = summary.sources.map(sourceExclusion);
  const includedCount = exclusions.filter((issue) => !issue).length;
  const excludedCount = summary.sources.length - includedCount;
  const latest = summary.latestReading;
  const canStartReading = connected && includedCount > 0 && !hasPendingSources && !busy && !isReading;

  return <div className={styles.settingsHome}>
    <header className={styles.header}><Link className={styles.wordmark} href="/">about-me</Link></header>
    {/* 다시 분석하는 동안에도 새 결과로 교체되기 전까지 마지막 성공 결과를 유지한다. */}
    {summary.latestReading && <DiscoveryHome result={summary.latestReading} />}
    <main className={styles.layout}>
      <div className={styles.introduction}>
        <h1>독서노트가 모인 곳을 알려 주세요</h1>
        <p className={styles.introDescription}>Notion 페이지나 데이터베이스 주소를 하나씩 추가하세요.</p>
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
            <label htmlFor="notion-address">Notion 소스 링크</label>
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
                  onAction={(action) => void submitConnectionAction({ action })} />;
              })}
            </ul>
            {confirmationFinished && accessibleCount === 0 && <p className={styles.notice}>
              접근을 확인한 소스가 없어요.{hasTemporaryFailure && ' 일시 오류가 난 소스는 ‘다시 확인’을 눌러 주세요.'}
              {hasAccessDenial && ' 권한이 부족한 소스는 ‘Notion 다시 승인’을 눌러 주세요.'}
            </p>}
            {connected && hasPendingSources && !busy && <button type="button" onClick={() => void submitConnectionAction({
              action: { action: 'verify-pending' },
            })}>대기 중인 소스 확인</button>}
          </>}
        </div>

        {!connected && <div className={styles.connectionAction} data-primary={connectIsPrimary}>
          {connectionExpired && <p className={styles.description}>Notion 연결이 만료됐어요. 다시 연결해 주세요.</p>}
          <button className={connectIsPrimary ? styles.primary : undefined} type="button" disabled={busy}
            onClick={() => void submitConnectionAction({ action: { action: 'connect' } })}>
            {connectionExpired ? 'Notion 다시 연결' : hasSources ? 'Notion 연결하고 확인' : 'Notion 연결'}
          </button>
        </div>}
        {connected && hasSources && <ReadingPanel reading={reading} latest={latest} isReading={isReading}
          canStart={canStartReading} excludedCount={excludedCount} analysisConfigured={summary.analysisConfigured} sourceNames={summary.sources.map((source, index) => ({ identifier: source.identifier, name: sourceNames[index] }))}
          onStart={() => void submitConnectionAction({ action: { action: 'start-reading' } })}
          onCancel={(identifier) => void submitConnectionAction({ action: { action: 'cancel-reading', identifier } })} />}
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
        ? '소스 ' + summary.sources.length + '개 모두 접근 확인'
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
  const pageExcluded = source.state === 'readable' && exclusion === 'page-list-unverified';
  // 저장된 보기는 원본과 페이지 ID가 같으므로 보기 ID의 끝자리를 표시해 구분한다.
  const viewIdentifier = source.isViewLink ? new URLSearchParams(source.address.split('?')[1]).get('v') : null;
  const displayAddress = source.isViewLink
    ? '탭' + (viewIdentifier ? ' · …' + viewIdentifier.slice(-4) : '')
    : source.address.replace(/^https:\/\/www\.notion\.so\/[a-f\d]{28}([a-f\d]{4})(?:\?.*)?$/i, 'notion.so/…$1');
  // 동명 소스는 주소 끝자리도 같을 수 있어 버튼의 접근성 이름에 목록 순서를 붙인다.
  const actionContext = duplicatePosition === undefined ? '' : ' · ' + displayAddress + ' · 소스 ' + duplicatePosition;
  return <li className={styles.source} data-failure={isFailure}>
    <div className={styles.sourceIdentity}>
      <h4>{name}</h4>
      <p className={styles.address} title={source.address}>
        <span aria-hidden="true">{displayAddress}</span>
        <span className={styles.screenReaderOnly}>{source.isViewLink && '탭 · '}{source.address}</span>
      </p>
    </div>
    {/* 일반 페이지는 접근돼도 분석에 쓰지 않으므로 성공·경고가 아닌 중립 상태로 보여준다. */}
    <span className={styles.sourceStatus} data-source-state={pageExcluded ? 'excluded' : source.state}>
      <StatusMark tone={pageExcluded ? 'off' : source.state === 'readable' ? 'success' : isFailure ? 'warning' : 'pending'} />
      <span>{pageExcluded ? '분석 제외' : sourceStates[source.state]}</span>
    </span>
    {source.state === 'unavailable' && <p className={styles.reason}>현재 승인한 워크스페이스에서 열 수 없어요. Notion에서 주소와 접근 권한을 확인해 주세요.</p>}
    {source.state === 'error' && <p className={styles.reason}>Notion 응답에서 접근 여부를 확인하지 못했어요. 다시 확인해 주세요.</p>}
    <SourceReadingNote source={source} exclusion={exclusion} readSource={readSource} />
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

// 행 아래 한 줄: 분석에서 빠지는 이유, 또는 탭 주소가 읽는 범위.
function SourceReadingNote({ source, exclusion, readSource }: { source: SourceSummary; exclusion?: ReadingIssue; readSource?: ReadingSource }) {
  const excluded = exclusion && exclusionCopy[exclusion];
  if (excluded) return <p className={styles.readingNote}>{excluded}</p>;
  if (exclusion || !source.isViewLink) return null;
  const scope = readSource
    ? tabCopy.afterReading(readSource.listed) + (readSource.tabScopeUnverified ? ' ' + tabCopy.scopeUnverified : '')
    : tabCopy.beforeReading;
  return <p className={styles.readingNote}>{scope}</p>;
}

// 분석의 주 행동. 진행 중에는 실제 단계와 취소를, 끝난 뒤에는 읽은 범위와 다시 분석을 보여준다.
function ReadingPanel({ reading, latest, isReading, canStart, excludedCount, sourceNames, analysisConfigured, onStart, onCancel }: {
  reading?: ReadingStatus; latest?: ReadingResult; isReading: boolean; canStart: boolean; excludedCount: number; analysisConfigured?: boolean;
  sourceNames: Array<{ identifier: string; name: string }>; onStart: () => void; onCancel: (identifier: string) => void;
}) {
  const progress = reading && isReading ? readingProgress(reading) : '';
  const partialReasons = latest?.sources.flatMap((source) => source.issues
    .filter((issue) => resultIssueCopy[issue])
    .map((issue) => (sourceNames.find((item) => item.identifier === source.identifier)?.name ?? '소스') + ': ' + resultIssueCopy[issue])) ?? [];
  // 빠진 소스나 소스별 문제가 하나라도 있으면 서버 판정과 관계없이 부분 분석으로 안내한다.
  const partial = Boolean(latest && (latest.partial || partialReasons.length > 0));
  const tabScopeUnverified = Boolean(latest?.sources.some((source) => source.tabScopeUnverified));
  // 모델 분석 결과가 아직 없으므로 발견으로 부르지 않고, 서버가 검증한 출처별 읽은 기록 수만 보여준다.
  const verifiedSources = sourceNames.map((source) => ({
    ...source, count: latest?.notes.filter((note) => note.sourceIdentifiers.includes(source.identifier)).length ?? 0,
  })).filter((source) => source.count > 0);
  // 서버에 분석 설정(API 키)이 없으면 시작 요청도 409로 거절되므로 버튼을 막고 같은 문구로 알린다.
  const analysisMissing = analysisConfigured === false;
  const startEnabled = canStart && !analysisMissing;
  const ctaReason = analysisMissing ? analysisSetupRequired
    : excludedCount > 0 ? '분석에서 빠지는 소스 ' + excludedCount + '개' + (canStart ? '' : ' · ' + readingOnlyTabs)
      : '';
  const ended = reading && !isReading && (reading.phase === 'cancelled' || reading.phase === 'failed') ? reading : undefined;
  return <>
    {latest && !isReading && <div className={styles.readingResult}>
      <p className={styles.summary} data-warning={partial || tabScopeUnverified}>
        <StatusMark tone={partial || tabScopeUnverified ? 'warning' : 'success'} />
        읽은 기록 {latest.notes.length}건{partial && ' · 부분 분석'}{tabScopeUnverified && ' · 탭 범위 미검증'}
      </p>
      {verifiedSources.length > 0 && <ul className={styles.readingSources} aria-label="읽은 출처">
        {verifiedSources.map((source) => <li key={source.identifier}>{source.name} · 기록 {source.count}건</li>)}
      </ul>}
      {partialReasons.map((reason) => <p key={reason} className={styles.readingNote}>{reason}</p>)}
      <p className={styles.readingNote}>마지막으로 읽은 시각 {formatFinishedAt(latest.finishedAt)}</p>
    </div>}
    {latest && !discoveriesOf(latest).length && !isReading && analysisConfigured && <p className={styles.readingNote + ' ' + styles.findingEmpty}>
      근거가 충분한 발견을 찾지 못했어요. 읽은 기록과 출처는 위와 같아요.
    </p>}
    {ended && <p className={styles.notice} role="alert">
      {ended.phase === 'cancelled' ? '분석을 취소했어요. 소스는 그대로예요.' : ended.message || '분석을 끝내지 못했어요. 다시 시도해 주세요.'}
      {ended.phase === 'failed' && Boolean(ended.read) && <> 이번에 읽은 기록 {ended.read}건.</>}
    </p>}
    <div className={styles.connectionAction} data-primary="true">
      <p className={styles.description}>{progress || ctaReason}</p>
      {isReading && reading
        ? <button type="button" disabled={reading.phase === 'cancelling'} onClick={() => onCancel(reading.identifier)}>
            {reading.phase === 'cancelling' ? '취소하는 중' : '취소'}
          </button>
        : <button className={styles.primary} type="button" disabled={!startEnabled} onClick={onStart}>
            {latest ? '다시 분석' : '독서노트 분석하기'}
          </button>}
    </div>
  </>;
}

// 새 결과는 findings 목록, 이전 결과는 finding 한 장으로 저장돼 있어 둘 다 읽는다.
function discoveriesOf(result: ReadingResult): Discovery[] {
  return result.findings ?? (result.finding ? [result.finding] : []);
}

// 연결 설정 위에 보이는 발견 홈. 반복 관심사(근거 노트 수)와 생각의 흐름(날짜가 확인된 감상)을 나눠 보여준다.
// 두 영역은 같은 읽기 범위를 쓰므로 범위 안내를 한 번만 둔다. 원문 링크는 실제로 읽은 노트 주소만 쓴다.
function DiscoveryHome({ result }: { result: ReadingResult }) {
  const discoveries = discoveriesOf(result);
  if (!discoveries.length) return null;
  const notesById = new Map(result.notes.map((note) => [note.identifier, note]));
  const withNotes = discoveries.map((discovery) => ({
    ...discovery,
    evidence: discovery.evidence.flatMap((item) => {
      const note = notesById.get(item.noteId);
      return note ? [{ ...item, address: note.address }] : [];
    }),
  })).filter((discovery) => discovery.evidence.length > 0);
  const interests = withNotes.filter((discovery) => discovery.kind === 'interest');
  const shifts = withNotes.filter((discovery) => discovery.kind === 'shift');
  if (!interests.length && !shifts.length) return null;
  const largest = Math.max(1, ...interests.map((discovery) => discovery.evidence.length));
  const tabScopeUnverified = result.sources.some((source) => source.tabScopeUnverified);
  const partial = result.partial || result.sources.some((source) => source.issues.length > 0);
  return <section className={styles.discoveryHome} aria-labelledby="discovery-heading">
    <div className={styles.discoveryHeader}>
      <h2 id="discovery-heading">독서노트에서 찾은 발견</h2>
      <p className={styles.discoveryScope}>
        읽은 기록 {result.notes.length}건 기준{partial && ' · 부분 분석'}{tabScopeUnverified && ' · 탭 범위 미검증'}
      </p>
    </div>
    <div className={styles.discoveryGrid}>
      {interests.length > 0 && <div className={styles.discoveryBlock}>
        <h3>반복 관심사</h3>
        <ul className={styles.interestList}>
          {interests.map((discovery, index) => <li key={index + ':' + discovery.title}>
            <details className={styles.interest}>
              <summary>
                <span className={styles.interestTitle}>{discovery.title}</span>
                <span className={styles.interestCount}>노트 {discovery.evidence.length}개</span>
                <span className={styles.interestBar} aria-hidden="true">
                  <span style={{ width: (discovery.evidence.length / largest) * 100 + '%' }} />
                </span>
              </summary>
              <p className={styles.findingSummary}>{discovery.summary}</p>
              <EvidenceList evidence={discovery.evidence} label={discovery.title + ' 근거 기록'} />
            </details>
          </li>)}
        </ul>
      </div>}
      {shifts.length > 0 && <div className={styles.discoveryBlock}>
        <h3>생각의 흐름</h3>
        {shifts.map((discovery, index) => <article key={index + ':' + discovery.title} className={styles.shift}>
          <h4>{discovery.title}</h4>
          <p className={styles.findingSummary}>{discovery.summary}</p>
          <EvidenceList evidence={discovery.evidence} label={discovery.title + ' 시점별 기록'} timeline />
        </article>)}
      </div>}
    </div>
  </section>;
}

function EvidenceList({ evidence, label, timeline = false }: {
  evidence: Array<DiscoveryEvidence & { address: string }>; label: string; timeline?: boolean;
}) {
  return <ol className={timeline ? styles.timeline : styles.findingEvidence} aria-label={label}>
    {evidence.map((item, index) => <li key={item.noteId}>
      <span className={styles.findingDate}>{item.date ?? '날짜 미상'}</span>
      {item.quote && <q>{item.quote}</q>}
      {item.address.startsWith('https://')
        ? <a href={item.address} target="_blank" rel="noopener noreferrer">근거 {index + 1} 원문 열기</a>
        : <span>근거 {index + 1}</span>}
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

function formatFinishedAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
}

function StatusMark({ tone }: { tone: 'success' | 'warning' | 'pending' | 'off' }) {
  return <span className={styles.statusIcon} data-tone={tone} aria-hidden="true">
    {tone === 'success' ? '✓' : tone === 'warning' ? '!' : ''}
  </span>;
}
