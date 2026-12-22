'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { Discovery, DiscoveryEvidence, ReadingIssue, ReadingResult, ReadingStatus } from './reading-contract';
import type { ConnectionSummary } from './source';
import type { DiscoveryActions } from './discovery-contract';
import { formatDate, formatReadingTime, formatStaleReadingBadge } from './format';
import { ReadingButton, scopeChanged, useReadingControls } from './reading-controls';
import type { ResultScope } from './reading-controls';
import { Timeline } from './timeline';
import { useNotionConnection } from './use-notion-connection';
import { DemoEntryLink } from './demo/demo-entry';
import styles from './settings.module.css';

// 결과 범위 안내에서 주소 이름 뒤에 붙는 짧은 사유.
const resultIssueCopy: Partial<Record<ReadingIssue, string>> = {
  'page-list-unverified': '독서노트 목록을 찾지 못했어요.',
  'tab-required': '독서노트 목록을 찾지 못했어요.',
  'access-unconfirmed': '접근을 확인하지 못해 분석에서 빠졌어요.',
  'list-incomplete': '목록을 끝까지 읽지 못했어요.',
  'body-incomplete': '일부 노트 본문을 끝까지 읽지 못했어요.',
  'rate-limited': 'Notion 요청 한도에 걸려 일부만 읽었어요.',
};
const removedSourceNote = '삭제한 독서노트 주소의 노트가 포함돼 있어요';

// 홈은 연결과 분석 상태에 맞는 행동과 마지막 발견을 보여준다.
export function DiscoveryHome({ initialSummary }: { initialSummary?: ConnectionSummary }) {
  const { summary, activity, notice, submitConnectionAction } = useNotionConnection(initialSummary);
  const { connected, reading, ended, isReading, startEnabled, startReason, sourceLabels, startReading, cancelReading } =
    useReadingControls({ summary, activity, submitConnectionAction });
  return <DiscoveryScreen connected={connected} result={summary.latestReading} discoveryActions={summary.discoveryActions} scope={summary.latestScope} reading={reading} ended={ended} isReading={connected && isReading} notice={notice} activity={activity}
      startEnabled={startEnabled} startReason={startReason} analysisConfigured={summary.analysisConfigured} sourceNames={sourceLabels}
      onStart={startReading} onCancel={cancelReading} />;
}

// 요약 바의 [독서노트에 질문하기]가 스크롤로 화면 위쪽 밖(고정 띠 아래 포함)으로 나간 동안만 작은 고정 버튼을 보여 준다.
// 원래 버튼이 조금이라도 보이면 바로 숨겨 두 버튼이 동시에 보이지 않게 한다. 고정 띠가 있으면 그 바로 아래에 둔다.
function useStickyAsk({ target, enabled }: { target: RefObject<HTMLAnchorElement | null>; enabled: boolean }) {
  const [state, setState] = useState({ visible: false, top: 12 });
  // 고정 띠는 화면 폭에 따라 높이가 바뀔 수 있어, 높이가 바뀔 때마다 다시 재고 관찰을 새로 만든다.
  const [bannerHeight, setBannerHeight] = useState(0);
  useEffect(() => {
    const banner = document.querySelector<HTMLElement>('[data-sticky-banner]');
    if (!banner) return;
    const measure = () => setBannerHeight(banner.offsetHeight);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(banner);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    const element = target.current;
    if (!enabled || !element) {
      setState((current) => current.visible ? { ...current, visible: false } : current);
      return;
    }
    const top = bannerHeight + 12;
    // 고정 띠에 가려진 부분은 화면 밖으로 본다.
    const observer = new IntersectionObserver(([entry]) => {
      const above = entry.boundingClientRect.bottom <= bannerHeight;
      setState({ visible: !entry.isIntersecting && above, top });
    }, { rootMargin: -bannerHeight + 'px 0px 0px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [target, enabled, bannerHeight]);
  return state;
}

// 새 결과는 findings 목록, 이전 결과는 finding 한 장으로 저장돼 있어 둘 다 읽는다.
function discoveriesOf(result: ReadingResult): Discovery[] {
  return result.findings ?? (result.finding ? [result.finding] : []);
}

// 예시 둘러보기에서 바꾸는 부분: 위 고정 띠, 홈·질문 주소, 다시 분석 옆 안내, 카드 아래 동작. 독서노트 관리 링크는 숨긴다.
// readingActions가 false면 진행 중에도 요약 바에 취소 등 동작을 두지 않는다(예시 진입 재연).
export type DiscoveryVariant = { banner: ReactNode; home: string; ask: string; startNote: string; cardActions: (discovery: Discovery) => ReactNode; readingActions?: boolean };

// 분석 결과가 있을 때의 홈. 요약 바(분석 범위·시각과 다시 분석·소스 관리), 범위 안내 한 번, 발견 목록 순서로 보여준다.
// 분석 진행·실패·취소는 요약 바 자리에서 한 줄로 알리고, 새 결과로 바뀌기 전까지 마지막 발견을 유지한다.
export function DiscoveryScreen({ connected, result, discoveryActions, scope, reading, ended, isReading, notice, activity, startEnabled, startReason, analysisConfigured, sourceNames, onStart, onCancel, variant }: {
  connected: boolean; result?: ReadingResult; discoveryActions?: Record<string, DiscoveryActions>; scope?: ResultScope; reading?: ReadingStatus; ended: string; isReading: boolean; notice: string; activity: string;
  startEnabled: boolean; startReason: string; analysisConfigured?: boolean; sourceNames: Array<{ identifier: string; name: string }>;
  onStart: () => void; onCancel: (identifier: string) => void; variant?: DiscoveryVariant;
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
  const askPath = variant?.ask ?? '/ask';
  const askLink = useRef<HTMLAnchorElement>(null);
  const stickyAsk = useStickyAsk({ target: askLink, enabled: Boolean(result) });
  const changedScope = scopeChanged(scope);
  // 주소 변경은 재분석이 필요한 더 구체적인 이유이므로 배지 하나만 표시한다.
  const analysisBadge = changedScope
    ? scope && scope.added > 0 ? '새 주소 ' + scope.added + '개' : '주소 변경'
    : result && !isReading ? formatStaleReadingBadge(result.finishedAt) : undefined;
  return <div className={styles.settingsHome}>
    {variant?.banner}
    <header className={styles.header}><Link className={styles.wordmark} href={variant?.home ?? '/'}>about-me</Link></header>
    {result && <Link className={styles.stickyAsk} href={askPath} data-visible={stickyAsk.visible} style={{ top: stickyAsk.top }}
      aria-hidden={!stickyAsk.visible} tabIndex={stickyAsk.visible ? undefined : -1}>독서노트에 질문하기</Link>}
    <main className={styles.discoveryHome} aria-labelledby="discovery-heading">
      <h1 id="discovery-heading" className={styles.discoveryTitle}>독서노트에서 찾은 발견</h1>
      {showBar && <div className={result ? styles.summaryBar + ' ' + styles.resultSummaryBar : styles.summaryBar}>
        <div className={styles.summaryText}>
          {alert && <p className={styles.summaryAlert} role="alert">{alert}</p>}
          {result ? <div className={styles.analysisStatus}>
            {isReading && reading ? <>
              <p>{status}</p>
              <button type="button" className={styles.summaryTextAction} disabled={reading.phase === 'cancelling'}
                onClick={() => onCancel(reading.identifier)}>{reading.phase === 'cancelling' ? '취소하는 중' : '취소'}</button>
            </> : <>
              <p className={styles.lastAnalysis}>마지막 분석 {formatReadingTime(result.finishedAt)} · 노트 {result.notes.length}건</p>
              {analysisBadge && <span className={styles.scopeBadge}>{analysisBadge}</span>}
            </>}
          </div> : !alert && status ? <p>{status}</p> : null}
          {result && !isReading && !alert && !startEnabled && startReason && <p className={styles.summaryReason}>{startReason}</p>}
          {result && variant && <p className={styles.summaryReason}>{variant.startNote}</p>}
        </div>
        {result ? <div className={styles.resultActions}>
          <Link ref={askLink} className={styles.barLink + ' ' + styles.primaryLink} href={askPath}>독서노트에 질문하기</Link>
          <div className={styles.secondaryActions}>
            {!isReading && <button type="button" className={styles.summaryTextAction} disabled={!startEnabled} onClick={onStart}>
              <span aria-hidden="true">↻</span> 다시 분석
            </button>}
            {!variant && <Link className={styles.summaryTextAction} href="/sources">독서노트 관리</Link>}
          </div>
        </div> : <div className={styles.summaryActions}>
          {isReading && (reading || !variant) && variant?.readingActions !== false && <ReadingButton reading={reading} isReading={isReading} startEnabled={startEnabled} hasResult={false}
            onStart={onStart} onCancel={onCancel} />}
          {isReading && !variant && <Link className={styles.barLink} href="/sources">독서노트 관리</Link>}
        </div>}
        <p className={styles.screenReaderOnly} role="status">{alert ? '' : status}</p>
      </div>}
      {partial && <details className={styles.scopeNotice}>
        <summary>일부 노트는 읽지 못했어요 <span className={styles.scopeMore}>자세히</span></summary>
        <ul>
          {reasons.map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
      </details>}
      {result && (discoveries.length ? <DiscoveryContent result={result} discoveries={discoveries} actions={discoveryActions} removedSources={scope?.removedSourceIdentifiers ?? []} cardActions={variant?.cardActions} />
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
          <DemoEntryLink />
        </div>
      </div>}
    </main>
  </div>;
}

// 반복 관심사(근거 노트 수)와 생각의 흐름(날짜가 확인된 감상)을 나눠 보여준다. 원문 링크는 실제로 읽은 노트 주소만 쓴다.
// 결과 뒤에 출처가 모두 삭제된 근거 노트가 하나라도 있는 발견에는 그 사실을 표시한다.
// 예시 둘러보기(/demo)는 cardActions로 카드 아래 동작을 바꿔, 서버를 부르는 이어 묻기·비교 링크 대신 저장된 비교를 연다.
export function DiscoveryContent({ result, discoveries, removedSources, actions, cardActions }: {
  result: ReadingResult; discoveries: Discovery[]; removedSources: string[]; actions?: Record<string, DiscoveryActions>;
  cardActions?: (discovery: Discovery) => ReactNode;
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
              {cardActions ? cardActions(discovery) : <DiscoveryCardActions discoveryId={discovery.discoveryId} actions={actions} />}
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
          {cardActions ? cardActions(discovery) : <DiscoveryCardActions discoveryId={discovery.discoveryId} actions={actions} />}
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
