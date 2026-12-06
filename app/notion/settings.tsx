'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { ConnectionAction, ConnectionSummary, SourceSummary } from './source';
import { maximumSources } from './source';
import { useNotionConnection } from './use-notion-connection';
import styles from './settings.module.css';

type SourceAction = Extract<ConnectionAction, { identifier: string }>;

const sourceStates = {
  pending: '확인 대기',
  readable: '접근 확인',
  unavailable: '접근 불가 · 권한 확인',
  error: '확인 실패 · 다시 시도',
};

// 계정 연결 여부와 각 주소의 접근 확인 결과를 별도로 보여준다.
export function NotionSettings() {
  const { summary, activity, notice, submitConnectionAction } = useNotionConnection();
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
  const hasSavedView = summary.sources.some(({ isViewLink }) => isViewLink);
  const connectIsPrimary = !connected && (hasSources || connectionExpired);
  const sourceNames = summary.sources.map((source, index) => source.title || '소스 ' + (index + 1));

  return <div className={styles.settingsHome}>
    <header className={styles.header}><Link className={styles.wordmark} href="/">about-me</Link></header>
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
                placeholder="Notion 링크 붙여넣기" disabled={busy || summary.sources.length >= maximumSources}
                value={draft} onChange={(event) => setDraft(event.target.value)} />
              <button className={connectIsPrimary ? undefined : styles.primary}
                disabled={busy || !draft.trim() || summary.sources.length >= maximumSources}>주소 추가</button>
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
                return <SourceRow key={source.identifier} source={source} name={name} duplicatePosition={duplicatePosition} busy={busy}
                  canRecover={connected}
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
        {hasSources && <div className={styles.nextStep}>
          {hasSavedView && <p>접근 확인 단계에는 보기 필터가 적용되지 않아요.</p>}
          <p>독서노트 분석은 준비 중이에요.</p>
        </div>}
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
function SourceRow({ source, name, duplicatePosition, busy, canRecover, onAction }: {
  source: SourceSummary; name: string; duplicatePosition?: number; busy: boolean; canRecover: boolean;
  onAction: (action: SourceAction) => void;
}) {
  const isFailure = source.state === 'unavailable' || source.state === 'error';
  // 저장된 보기는 원본과 페이지 ID가 같으므로 보기 ID의 끝자리를 표시해 구분한다.
  const viewIdentifier = source.isViewLink ? new URLSearchParams(source.address.split('?')[1]).get('v') : null;
  const displayAddress = source.isViewLink
    ? '저장된 보기' + (viewIdentifier ? ' · …' + viewIdentifier.slice(-4) : '')
    : source.address.replace(/^https:\/\/www\.notion\.so\/[a-f\d]{28}([a-f\d]{4})(?:\?.*)?$/i, 'notion.so/…$1');
  // 동명 소스는 주소 끝자리도 같을 수 있어 버튼의 접근성 이름에 목록 순서를 붙인다.
  const actionContext = duplicatePosition === undefined ? '' : ' · ' + displayAddress + ' · 소스 ' + duplicatePosition;
  return <li className={styles.source} data-failure={isFailure}>
    <div className={styles.sourceIdentity}>
      <h4>{name}</h4>
      <p className={styles.address} title={source.address}>
        <span aria-hidden="true">{displayAddress}</span>
        <span className={styles.screenReaderOnly}>{source.isViewLink && '저장된 보기 · '}{source.address}</span>
      </p>
    </div>
    <span className={styles.sourceStatus} data-source-state={source.state}>
      <StatusMark tone={source.state === 'readable' ? 'success' : isFailure ? 'warning' : 'pending'} />
      <span>{sourceStates[source.state]}</span>
    </span>
    {source.state === 'unavailable' && <p className={styles.reason}>현재 승인한 워크스페이스에서 열 수 없어요. Notion에서 주소와 접근 권한을 확인해 주세요.</p>}
    {source.state === 'error' && <p className={styles.reason}>Notion 응답에서 접근 여부를 확인하지 못했어요. 다시 확인해 주세요.</p>}
    <div className={styles.actions}>
      {canRecover && isFailure && (source.state === 'unavailable'
        ? <button className={styles.recover} type="button" disabled={busy} aria-label={name + ' Notion 다시 승인' + actionContext} onClick={() => onAction({ action: 'reauthorize', identifier: source.identifier })}>Notion 다시 승인</button>
        : <button className={styles.recover} type="button" disabled={busy} aria-label={name + ' 다시 확인' + actionContext} onClick={() => onAction({ action: 'retry', identifier: source.identifier })}>다시 확인</button>)}
      <button className={styles.remove} type="button" disabled={busy} aria-label={name + ' 제거' + actionContext} onClick={() => onAction({ action: 'remove', identifier: source.identifier })}>제거</button>
    </div>
  </li>;
}

function StatusMark({ tone }: { tone: 'success' | 'warning' | 'pending' | 'off' }) {
  return <span className={styles.statusIcon} data-tone={tone} aria-hidden="true">
    {tone === 'success' ? '✓' : tone === 'warning' ? '!' : ''}
  </span>;
}
