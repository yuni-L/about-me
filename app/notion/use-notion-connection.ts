'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { questionConnectionHeader } from './question-contract';
import { readingActive } from './reading-contract';
import { clearObsoleteQuestionStorage, removeQuestionStorage } from './question-storage';
import { connectionStorageWarning } from './source';
import type { ConnectionAction, ConnectionResponse, ConnectionSummary } from './source';
import { appPath } from './base-path';

const emptySummary: ConnectionSummary = { connection: 'disconnected', sources: [], busy: false };
const readingPollInterval = 1500;
const connectionMessages: Record<string, string> = {
  invalid: 'Notion 연결 요청이 만료됐거나 현재 브라우저의 요청과 일치하지 않아요. 다시 연결해 주세요.',
  denied: 'Notion 승인이 취소됐어요. 추가한 링크는 남아 있어요.',
  failed: 'Notion 승인을 연결로 바꾸지 못했어요. 다시 시도해 주세요.',
};
// 요청마다 화면에 보여주는 진행 문구. 예시 진입 재연도 같은 문구를 쓴다.
export const actionProgress: Record<ConnectionAction['action'], string> = {
  add: '링크 추가 중',
  search: '내 Notion 검색 중',
  disconnect: 'Notion 연결 해제 중',
  connect: 'Notion 승인 화면 여는 중',
  reauthorize: 'Notion 승인 화면 여는 중',
  remove: '독서노트 주소 제거 중',
  retry: '독서노트 주소 다시 확인 중',
  'verify-pending': '추가한 독서노트 주소 확인 중',
  'start-reading': '독서노트 분석 시작하는 중',
  'cancel-reading': '분석 취소 요청 중',
  'select-tables': '읽을 표 저장하는 중',
};
export const connectionCheckingText = '연결 상태 확인 중';

// 현재 연결 상태를 불러오고 주소 추가·접근 확인·OAuth 이동 요청을 한곳에서 관리한다.
// 서버가 렌더링한 초기 상태가 있으면 그것으로 시작하고, 마운트 후 최신 상태를 한 번 더 확인한다.
export function useNotionConnection(initialSummary?: ConnectionSummary) {
  const [summary, setSummary] = useState(initialSummary ?? emptySummary);
  const [activity, setActivity] = useState(initialSummary ? '' : connectionCheckingText);
  const [notice, setNotice] = useState('');
  const [storageWarning, setStorageWarning] = useState(false);
  const [ready, setReady] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  // 요청 순서 번호. 먼저 보낸 요청의 응답이 늦게 도착하면 더 최근 응답을 덮지 않도록 버린다.
  const issuedSequence = useRef(0);
  const appliedSequence = useRef(0);

  // 홈과 독서노트 관리에서도 확인된 연결 변경을 반영하고, 열린 화면에서는 만료 시각에 해당 기록을 지운다.
  const questionStorageConfirmed = summary.questionStorage !== undefined;
  const questionStorageIdentity = summary.questionStorage?.identity;
  const questionStorageExpiresAt = summary.questionStorage?.expiresAt;
  useEffect(() => {
    if (!questionStorageConfirmed) return;
    clearObsoleteQuestionStorage(questionStorageIdentity);
    if (!questionStorageIdentity || !questionStorageExpiresAt) return;
    const timer = setTimeout(() => removeQuestionStorage(questionStorageIdentity), Math.max(0, questionStorageExpiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [questionStorageConfirmed, questionStorageIdentity, questionStorageExpiresAt]);

  // 초기 조회와 사용자 액션에 같은 응답 처리를 적용한다. 취소된 응답은 화면에 반영하기 전에 걸러낸다.
  const requestConnection = useCallback(async ({ action, signal, connectionIdentity }: { action?: ConnectionAction; signal: AbortSignal; connectionIdentity?: string }) => {
    const sequence = ++issuedSequence.current;
    const response = await fetch(appPath('/api/notion'), {
      method: action ? 'POST' : 'GET',
      headers: action ? {
        'Content-Type': 'application/json',
        ...(connectionIdentity ? { [questionConnectionHeader]: connectionIdentity } : {}),
      } : undefined,
      body: action ? JSON.stringify(action) : undefined,
      cache: 'no-store',
      referrerPolicy: 'same-origin',
      signal,
    });
    const connectionResponse: ConnectionResponse = await response.json();
    signal.throwIfAborted();
    if (sequence > appliedSequence.current) {
      appliedSequence.current = sequence;
      setSummary(connectionResponse);
      if (connectionResponse.message) setNotice(connectionResponse.message);
    }
    return { accepted: response.ok, connectionResponse };
  }, []);

  // 한 번에 요청 하나만 실행한다. 종료 시 현재 요청의 잠금만 해제해 늦은 응답이 다음 요청 상태를 지우지 않게 한다.
  const runRequest = useCallback(async ({ run, failureMessage, onSettled }: {
    run: (signal: AbortSignal) => Promise<'redirecting' | void>;
    failureMessage: string;
    onSettled?: () => void;
  }) => {
    if (activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    let redirecting = false;
    try {
      redirecting = await run(controller.signal) === 'redirecting';
    } catch {
      if (!controller.signal.aborted) setNotice(failureMessage);
    } finally {
      if (activeRequest.current === controller && !redirecting) {
        activeRequest.current = null;
        setActivity('');
        onSettled?.();
      }
    }
  }, []);

  useEffect(() => {
    // 콜백 결과를 읽은 뒤 URL에서 지워 새로고침 때 같은 안내가 다시 뜨지 않게 한다.
    const address = new URL(window.location.href);
    const connectionResult = address.searchParams.get('connection');
    const storageResult = address.searchParams.get('connection-storage');
    if (connectionResult !== null || storageResult !== null) {
      address.searchParams.delete('connection');
      address.searchParams.delete('connection-storage');
      window.history.replaceState(null, '', address.pathname + address.search + address.hash);
      if (connectionResult === 'connected' && storageResult === 'failed') setStorageWarning(true);
      else if (connectionResult && Object.hasOwn(connectionMessages, connectionResult)) setNotice(connectionMessages[connectionResult]);
    }

    // 뒤로가기로 승인 전 화면이 복원되면 이전 요청 잠금이 남을 수 있어 현재 세션을 다시 불러온다.
    function restoreFromConsent(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }

    window.addEventListener('pageshow', restoreFromConsent);
    void runRequest({
      failureMessage: '연결 상태를 불러오지 못했어요. 페이지를 새로고침해 주세요.',
      onSettled: () => setReady(true),
      run: async (signal) => {
        const { connectionResponse } = await requestConnection({ signal });
        // 연결 상태를 먼저 확인한 뒤, 서버 목록에 남아 있는 미확인 소스만 자동으로 확인한다.
        if (connectionResponse.connection === 'connected' && !connectionResponse.busy
            && connectionResponse.sources.some(({ state }) => state === 'pending')) {
          setActivity(actionProgress['verify-pending']);
          await requestConnection({ action: { action: 'verify-pending' }, signal });
        }
      },
    });
    return () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
      window.removeEventListener('pageshow', restoreFromConsent);
    };
  }, [requestConnection, runRequest]);

  // 승인 URL을 받으면 브라우저가 Notion으로 이동할 때까지 잠금을 유지해 중복 승인을 막는다.
  // 분석이 진행 중이면 서버 상태를 주기적으로 다시 읽는다. 사용자 요청이 진행 중인 동안에는 그 응답을 기다린다.
  const readingIdentifier = readingActive(summary.reading) ? summary.reading?.identifier : undefined;
  useEffect(() => {
    if (!readingIdentifier) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    const poll = async () => {
      if (!activeRequest.current) {
        try {
          await requestConnection({ signal: controller.signal });
          failures = 0;
        } catch {
          if (controller.signal.aborted) return;
          failures += 1;
          if (failures === 3) setNotice('분석 진행 상태를 불러오지 못하고 있어요. 연결을 확인하면 이어서 표시해요.');
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, readingPollInterval);
    };
    timer = setTimeout(poll, readingPollInterval);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [readingIdentifier, requestConnection]);

  function submitConnectionAction({ action, onAccepted, onSettled, preserveStorageWarning }: {
    action: ConnectionAction; onAccepted?: (response: ConnectionResponse) => void; onSettled?: () => void; preserveStorageWarning?: boolean;
  }) {
    return runRequest({
      failureMessage: '요청을 완료하지 못했어요. 다시 시도해 주세요.',
      onSettled,
      run: async (signal) => {
        setActivity(action.action === 'add' && summary.connection === 'connected'
          ? '새 독서노트 주소 확인 중' : actionProgress[action.action]);
        setNotice('');
        if (!preserveStorageWarning) setStorageWarning(false);
        const verifyConnection = action.action === 'search' || action.action === 'disconnect' || action.action === 'add';
        const { accepted, connectionResponse } = await requestConnection({
          action, signal, connectionIdentity: verifyConnection ? questionStorageIdentity : undefined,
        });
        if (!accepted) return;
        if (action.action === 'disconnect' && questionStorageIdentity) removeQuestionStorage(questionStorageIdentity);
        onAccepted?.(connectionResponse);
        if ((action.action === 'connect' || action.action === 'reauthorize') && connectionResponse.authorizationAddress) {
          window.location.assign(connectionResponse.authorizationAddress);
          return 'redirecting';
        }
      },
    });
  }

  // 고른 주소는 한 건씩 기존 추가 요청으로 확인한다. 중간에 실패하면 아직 추가하지 않은 주소는 화면에 남는다.
  function addSelectedSources(addresses: string[]) {
    return runRequest({
      failureMessage: '선택한 독서노트 주소를 모두 추가하지 못했어요.',
      run: async (signal) => {
        setActivity('선택한 독서노트 주소 확인 중');
        setNotice('');
        setStorageWarning(false);
        for (const address of addresses) {
          const { accepted, connectionResponse } = await requestConnection({
            action: { action: 'add', address }, signal, connectionIdentity: questionStorageIdentity,
          });
          if (!accepted || connectionResponse.connection !== 'connected') break;
        }
      },
    });
  }

  return { summary, activity, notice: [storageWarning ? connectionStorageWarning : '', notice].filter(Boolean).join(' '),
    ready, submitConnectionAction, addSelectedSources };
}
