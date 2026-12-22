'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { ReadingIssue, ReadingSource } from './reading-contract';
import type { ConnectionAction, ConnectionSummary, SourceSummary } from './source';
import { allSourcesConfirmedText, connectedText, maximumSources } from './source';
import { scopeChanged, startLabel, useReadingControls } from './reading-controls';
import { NotionPicker } from './notion-picker';
import { useNotionConnection } from './use-notion-connection';
import { DemoEntryLink } from './demo/demo-entry';
import styles from './settings.module.css';

type SourceAction = Extract<ConnectionAction, { identifier: string }>;

// 주소 종류(보기·표·표가 든 페이지)는 앱이 알아서 처리하고, 화면에는 노트를 찾았는지 결과만 쓴다. Notion 구조 용어는 쓰지 않는다.
// 노트를 찾지 못한 주소(page-list-unverified·tab-required)는 상태 라벨과 한 줄 안내로 알린다.
// 접근 미확인은 행의 상태 표시가 이미 설명하므로 따로 두지 않는다.
const notesNotFound = { label: '노트를 찾지 못했어요', guide: '이 주소에서 독서노트 목록을 찾지 못했어요. 노트가 모여 있는 표를 열고 그 주소를 넣어 주세요.' };
const notFoundIssues = new Set<ReadingIssue>(['page-list-unverified', 'tab-required']);
const tableChoiceCopy = { label: '읽을 표를 골라 주세요', guide: '이 주소에 표가 여러 개 있어요. 읽을 표를 골라 주세요.' };
const notesCopy = {
  // 읽을 수 있고 아직 분석 전인 상태. 진행 중처럼 읽히지 않게 다음 행동(분석)을 함께 쓴다.
  beforeReading: '분석할 준비가 됐어요. 분석하면 노트를 읽어요.',
  afterReading: (count: number) => '노트 ' + count + '개를 읽을 수 있어요',
};
const readingInProgressOnHome = '분석이 진행 중이에요. 진행 상황과 취소는 발견 화면에서 볼 수 있어요.';

const sourceStates = {
  pending: '확인 대기',
  readable: '접근 확인',
  unavailable: '접근 불가 · 권한 확인',
  error: '확인 실패 · 다시 시도',
};

// 독서노트 주소 추가·확인과 재승인, 이 화면에서 시작한 분석의 발견 홈 이동을 맡는다.
export function SourcesScreen({ initialSummary }: { initialSummary?: ConnectionSummary }) {
  const { summary, activity, notice, ready, submitConnectionAction, addSelectedSources } = useNotionConnection(initialSummary);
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

  // 소스 관리에서 분석을 시작하거나 그 화면에서 분석이 끝나면 홈 요약 바에서 보도록 이동한다.
  // 시작 응답과 완료 감지가 같은 렌더에 겹쳐도 이 화면에서는 한 번만 이동한다.
  const movedHome = useRef(false);
  const goHome = useCallback(() => {
    if (movedHome.current) return;
    movedHome.current = true;
    router.push('/');
  }, [router]);
  const { busy, connected, hasPendingSources, reading, isReading, ended, exclusions, startEnabled, startReason, sourceNames, startReading } =
    useReadingControls({ summary, activity, submitConnectionAction, onStarted: goHome });
  const previousPhase = useRef(reading?.phase);
  useEffect(() => {
    const before = previousPhase.current;
    previousPhase.current = reading?.phase;
    if (before && before !== 'completed' && reading?.phase === 'completed') goHome();
  }, [reading?.phase, goHome]);

  const { accessibleCount, confirmationFinished, confirmationSummary, hasAccessDenial, hasTemporaryFailure } = summarizeSourceChecks(summary, hasPendingSources);
  // 오류가 있으면 경고 영역에서만 읽고, 평소에는 진행 상태와 확인 결과를 한 상태 영역에서 읽는다.
  const announcement = notice ? '' : activity || confirmationSummary || (connected ? connectedText : '');

  const connectionExpired = summary.connection === 'expired';
  const hasSources = summary.sources.length > 0;

  const latest = summary.latestReading;
  // 소스 관리에서 시작한 Notion 승인은 승인 뒤 소스 관리로 돌아오게 한다.
  const returnTo = { returnPath: '/sources' as const };

  // 이 연결에서 본 주소·분석·질문 기록이 없어지는 동작이므로 요청 전에 확인한다.
  function disconnect() {
    if (window.confirm('연결을 해제하면 이 앱에서 추가한 독서노트 주소, 마지막 분석, 질문 기록이 지워져요. 연결을 해제할까요?')) {
      void submitConnectionAction({ action: { action: 'disconnect' } });
    }
  }

  return <div className={styles.settingsHome}>
    <header className={styles.header}>
      <Link className={styles.wordmark} href="/">about-me</Link>
      <Link className={styles.backLink} href="/">← 발견으로</Link>
    </header>
    <main className={styles.layout}>
      <div className={styles.introduction}>
        <h1>연결한 독서노트</h1>
        {connected && <div className={styles.pickerConnection}>
          <span className={styles.connectionValue} data-status="connected">
            <StatusMark tone="success" />{connectedText}
          </span>
          <button type="button" className={styles.textButton} disabled={busy || isReading}
            onClick={disconnect}>연결 해제</button>
        </div>}
      </div>

      <section className={styles.notebook} aria-labelledby="source-heading">
        <h2 id="source-heading" className={styles.screenReaderOnly}>독서노트 추가</h2>
        <div className={styles.notebookSection}>
          {notice && <p className={styles.notice} role="alert">{notice}</p>}
          {connected ? <>
            <NotionPicker key={summary.questionStorage?.identity} ready={ready} locked={busy || isReading} sources={summary.sources}
              onSearch={({ query, automatic, onAccepted }) => void submitConnectionAction({
                action: { action: 'search', query }, preserveStorageWarning: automatic,
                onAccepted: (response) => onAccepted(response.searchResults ?? []),
              })} onAdd={(addresses) => void addSelectedSources(addresses)} />
            <details className={styles.directAdd}>
              <summary>주소로 직접 추가</summary>
              <form className={styles.form} onSubmit={addSource}>
                <label htmlFor="notion-address">독서노트 주소</label>
                <div className={styles.controls}>
                  <input ref={input} id="notion-address" type="url" inputMode="url" autoComplete="off" maxLength={2048}
                    placeholder="Notion 링크 붙여넣기" disabled={busy || isReading || summary.sources.length >= maximumSources}
                    value={draft} onChange={(event) => setDraft(event.target.value)} />
                  <button disabled={busy || isReading || !draft.trim() || summary.sources.length >= maximumSources}>주소 추가</button>
                </div>
              </form>
            </details>
          </> : <div className={styles.pickerConnectPrompt}>
            <p className={styles.introDescription}>{connectionExpired ? 'Notion을 다시 연결하면 내 독서노트를 고를 수 있어요.'
              : 'Notion을 연결하고 분석할 독서노트를 골라 주세요.'}</p>
            <button className={styles.primary} type="button" disabled={busy}
              onClick={() => void submitConnectionAction({ action: { action: 'connect', ...returnTo } })}>Notion 연결하기</button>
            <DemoEntryLink />
          </div>}
          <p className={styles.activity}>{activity}</p>
          <p className={styles.screenReaderOnly} role="status">{announcement}</p>
        </div>

        {connected && <div className={styles.notebookSection}>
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
            {hasPendingSources && !busy && <button type="button" onClick={() => void submitConnectionAction({
              action: { action: 'verify-pending' },
            })}>대기 중인 주소 확인</button>}
          </>}
        </div>}
        {connected && hasSources && <ReadingPanel ended={ended} hasResult={Boolean(latest)} scopeChanged={scopeChanged(summary.latestScope)} isReading={isReading}
          startEnabled={startEnabled} startReason={startReason} onStart={startReading} />}
      </section>
    </main>
  </div>;
}

// 목록의 대기 항목이 모두 확인된 뒤 성공 개수와 실패 유형을 요약한다.
function summarizeSourceChecks(summary: ConnectionSummary, hasPendingSources: boolean) {
  const accessibleCount = summary.sources.filter(({ state }) => state === 'readable').length;
  const confirmationFinished = summary.connection === 'connected' && summary.sources.length > 0 && !hasPendingSources;
  const confirmationSummary = confirmationFinished
    ? (accessibleCount === summary.sources.length
        ? allSourcesConfirmedText(summary.sources.length)
        : summary.sources.length + '개 중 ' + accessibleCount + '개 접근 확인')
    : '';
  const hasAccessDenial = summary.sources.some(({ state }) => state === 'unavailable');
  const hasTemporaryFailure = summary.sources.some(({ state }) => state === 'error');
  return { accessibleCount, confirmationFinished, confirmationSummary, hasAccessDenial, hasTemporaryFailure };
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

function StatusMark({ tone }: { tone: 'success' | 'warning' | 'pending' | 'off' }) {
  return <span className={styles.statusIcon} data-tone={tone} aria-hidden="true">
    {tone === 'success' ? '✓' : tone === 'warning' ? '!' : ''}
  </span>;
}
