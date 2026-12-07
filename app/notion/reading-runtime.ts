import { setTimeout as wait } from 'node:timers/promises';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { needsAuthorization } from './notion-client';
import { readingExclusion } from './reading-contract';
import type { BodyFailure, BodyFormatFailure, BodyReadingReport, ReadNote, ReadingIssue, ReadingSource, ReadingStatus } from './reading-contract';
import { normalizedIdentifier, parseSource, readsChosenView, readToolPayloads, resultObject, sourceFailureState, sourceViewAddresses } from './source';
import type { Source } from './source';

type Member = { identifier: string; sourceIdentifiers: string[]; row: Record<string, unknown> };
export type ReadingInputNote = ReadNote & { body: string };
type Reader = ReturnType<typeof createReader>;

const readTiming = globalThis as typeof globalThis & { aboutMeNextReadingCall?: number };
const interval = 550;
const maximumRetryDelay = 30_000;

function requestFailure(error: unknown): BodyFailure {
  return error instanceof Error && /timeout|timed? out|time limit/i.test(error.name + ' ' + error.message)
    ? 'timeout' : sourceFailureState(error) === 'unavailable' ? 'access-denied' : 'request-error';
}

// 공식 조회 도구만 순차적으로 호출하고 한 번의 짧은 제한 오류만 재시도한다.
function createReader({ client, signal, retry = true }: { client: Client; signal: AbortSignal; retry?: boolean }) {
  return async function read(name: 'notion-fetch' | 'notion-query-data-sources', args: Record<string, unknown>) {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      const now = Date.now();
      const scheduled = Math.max(now, readTiming.aboutMeNextReadingCall ?? now);
      readTiming.aboutMeNextReadingCall = scheduled + interval;
      await wait(scheduled - now, undefined, { signal });
      let response;
      try {
        response = await client.callTool({ name, arguments: args }, undefined, { signal, timeout: 12_000 });
      } catch (error) {
        signal.throwIfAborted();
        if (needsAuthorization(error)) throw error;
        const failure = requestFailure(error);
        if (retry && failure === 'timeout' && attempt === 0) continue;
        return { failure, payloads: [] };
      }
      signal.throwIfAborted();
      const error = resultObject(resultObject(response.structuredContent)?.error);
      if (!response.isError && !error) {
        return { payloads: readToolPayloads(response).flatMap((entry) => [entry, resultObject(entry.data), resultObject(entry.result)].filter((item) => item !== undefined)) };
      }
      const errorText = Array.isArray(response.content)
        ? response.content.map((entry) => resultObject(entry)?.text).filter((item): item is string => typeof item === 'string').join(' ')
        : '';
      const limited = ['rate_limited', 'usage_limit_reached'].includes(String(error?.code))
        || /rate_limited|usage_limit_reached/i.test(errorText);
      const retryMatch = errorText.match(/"retry_after_seconds"\s*:\s*(\d+(?:\.\d+)?)/);
      const seconds = typeof error?.retry_after_seconds === 'number' ? error.retry_after_seconds : retryMatch ? Number(retryMatch[1]) : undefined;
      const delay = typeof seconds === 'number' && seconds >= 0 ? seconds * 1000 : undefined;
      if (!retry || !limited || attempt > 0 || delay === undefined || delay > maximumRetryDelay) {
        const failure: BodyFailure = limited ? 'rate-limited' : /timeout|timed? out/i.test(String(error?.code) + errorText)
          ? 'timeout' : sourceFailureState(response) === 'unavailable' || sourceFailureState(error) === 'unavailable' ? 'access-denied' : 'request-error';
        if (retry && failure === 'timeout' && attempt === 0) continue;
        return { failure, payloads: [] };
      }
      await wait(Math.max(interval, delay), undefined, { signal });
    }
  };
}

// 행에 여러 식별자가 있으면 서로 같은 페이지인지 확인한다.
function memberIdentifier(row: Record<string, unknown>) {
  const page = resultObject(row.page);
  const identifiers = [row.id, row.page_id, row.pageId, page?.id]
    .flatMap((value) => typeof value === 'string' ? normalizedIdentifier(value) ?? [] : []);
  const address = parseSource(row.url ?? row.page_url ?? row.pageUrl ?? page?.url);
  if (address) identifiers.push(address.pageIdentifier);
  return new Set(identifiers).size === 1 ? identifiers[0] : undefined;
}

// 시작 주소와 조회 옵션을 유지한 채 서버의 다음 커서만 전달한다.
// 한 소스가 보기 여러 개(사용자가 고른 표들)를 읽으면 inView를 함께 써서 같은 노트를 한 번만 센다. 끝까지 읽었으면 true.
async function enumerateView({ source, viewAddress, inView, summary, members, read, report, queryAsText }: {
  source: Source; viewAddress: string; inView: Set<string>; summary: ReadingSource; members: Map<string, Member>; read: Reader;
  report: (listed: number) => void; queryAsText: boolean;
}) {
  const cursors = new Set<string>();
  let complete = false;
  let cursor: string | undefined;
  let missingRow = false;
  for (;;) {
    const data = { mode: 'view', view_url: viewAddress, page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) };
    const result = await read('notion-query-data-sources', { data: queryAsText ? JSON.stringify(data) : data });
    if (result.failure === 'rate-limited') summary.issues.push('rate-limited');
    const page = result.payloads.find((item) => [item.results, item.rows, item.items, item.pages].some(Array.isArray));
    if (!page) break;
    const rows = (page.results ?? page.rows ?? page.items ?? page.pages) as unknown[];
    for (const value of rows) {
      const row = resultObject(value);
      const identifier = row && memberIdentifier(row);
      if (!row || !identifier) {
        missingRow = true;
        continue;
      }
      if (inView.has(identifier)) continue;
      inView.add(identifier);
      const member = members.get(identifier);
      if (member) member.sourceIdentifiers.push(source.identifier);
      else members.set(identifier, { identifier, sourceIdentifiers: [source.identifier], row });
    }
    summary.listed = inView.size;
    report(members.size);
    missingRow ||= page.truncated === true;
    if (page.has_more !== true) {
      complete = page.has_more === false && !missingRow;
      break;
    }
    if (typeof page.next_cursor !== 'string' || !page.next_cursor || cursors.has(page.next_cursor)) break;
    cursor = page.next_cursor;
    cursors.add(cursor);
  }
  return complete;
}

const datePattern = /\b((?:19|20)\d{2})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})(?:일|\b)/;
const dateProperty = /(?:^date(?:[:_ -](?:start|end))?$|날짜|독서일|읽은\s*날|완독일|기록일|작성일|(?:read(?:ing)?|finished|review|entry)[\s_-]*date)/i;

function normalizeDate(value: unknown) {
  if (typeof value !== 'string') return null;
  const matched = value.match(datePattern);
  if (!matched) return null;
  const date = matched[1] + '-' + matched[2].padStart(2, '0') + '-' + matched[3].padStart(2, '0');
  const stamp = new Date(date + 'T00:00:00Z');
  return Number.isFinite(stamp.getTime()) && stamp.toISOString().startsWith(date) ? date : null;
}

// 생성·편집 시각 대신 노트 속성이나 본문에 명시된 날짜를 출처와 함께 기록한다.
function findNoteDate({ document, row, text, body }: {
  document: Record<string, unknown>; row: Record<string, unknown>; text: string; body: string;
}): Pick<ReadNote, 'date' | 'dateEvidence'> {
  const embedded = text.match(/<properties\b[^>]*>([\s\S]*?)<\/properties>/i)?.[1];
  let properties: Record<string, unknown> | undefined;
  try { if (embedded) properties = resultObject(JSON.parse(embedded)); } catch { /* 지원되는 날짜 속성만 사용한다. */ }
  const groups = [resultObject(document.properties), resultObject(resultObject(document.metadata)?.properties),
    properties, resultObject(row.properties), resultObject(row.data), row];
  for (const group of groups) {
    for (const [name, value] of Object.entries(group ?? {})) {
      if (/created|modified|edited|updated|생성|편집|수정/i.test(name)) continue;
      // 출간일처럼 책에 속한 날짜를 독서노트 작성 시점으로 가져오지 않는다.
      if (!dateProperty.test(name)) continue;
      const typed = resultObject(value);
      const date = normalizeDate(resultObject(typed?.date)?.start ?? typed?.start ?? value);
      if (date) return { date, dateEvidence: 'property' };
    }
  }
  for (const [index, line] of body.split('\n').entries()) {
    const label = line.match(/^\s*(?:[-*#]+\s*)?([^:：]{1,30})[:：]/)?.[1];
    if (!(label && dateProperty.test(label)) && !(index < 5 && /^\s*(?:#{1,6}\s*)?(?:\*\*)?(?:19|20)\d{2}/.test(line))) continue;
    const date = normalizeDate(line);
    if (date) return { date, dateEvidence: 'body' };
  }
  return { date: null, dateEvidence: null };
}

// 노트 페이지의 속성 중 사람이 쓴 텍스트 칸만 '이름: 값' 줄로 모은다.
// 날짜·생성/수정 시각, 링크, 체크박스(__YES__/__NO__), 여러 값(배열·관계), 숫자처럼 메타 정보인 칸은 뺀다.
function propertyText({ document, text }: { document: Record<string, unknown>; text: string }) {
  const embedded = text.match(/<properties\b[^>]*>([\s\S]*?)<\/properties>/i)?.[1];
  let properties = resultObject(document.properties);
  try { if (!properties && embedded) properties = resultObject(JSON.parse(embedded)); } catch { /* 읽을 수 없는 속성은 쓰지 않는다. */ }
  const lines: string[] = [];
  for (const [name, raw] of Object.entries(properties ?? {})) {
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (!value || /^date:/i.test(name) || dateProperty.test(name) || /created|modified|edited|updated|생성|편집|수정/i.test(name)) continue;
    if (/^https?:\/\//i.test(value) || /^__(?:YES|NO)__$/.test(value) || /^-?\d+(?:\.\d+)?$/.test(value)) continue;
    if (/^[[{][\s\S]*[\]}]$/.test(value) || (value.length <= 30 && normalizeDate(value))) continue;
    lines.push(name + ': ' + value);
  }
  return lines.join('\n');
}

function documentContent(document: Record<string, unknown>) {
  if (typeof document.markdown === 'string') return document.markdown.trim();
  const text = typeof document.text === 'string' ? document.text : '';
  const wrapped = text.match(/<content\b[^>]*>([\s\S]*?)<\/content>/i)?.[1];
  if (wrapped !== undefined) return wrapped.trim();
  if (document.content_type === 'markdown' && typeof document.text === 'string') return text.trim();
  if (typeof document.body === 'string') return document.body.trim();
  if (typeof document.content === 'string') return document.content.trim();
  // 본문 블록 없이 속성만 있는 페이지는 <blank-page>로 온다(실데이터 확인). 형식 오류가 아니라 빈 본문이다.
  if (/<content\s*\/>/i.test(text) || /<blank-page\b[^>]*(?:\/>|>\s*<\/blank-page\s*>)/i.test(text) || (Object.hasOwn(document, 'text') && !text.trim())) return '';
}

function blockReference({ value, pageIdentifier }: { value: string; pageIdentifier: string }) {
  const direct = normalizedIdentifier(value);
  if (direct) return direct;
  const scheme = value.match(/^notion:(?:\/\/)?(?:block\/)?([\da-f-]+)$/i)?.[1];
  if (scheme) return normalizedIdentifier(scheme);
  const address = parseSource(value);
  if (address?.pageIdentifier !== pageIdentifier) return;
  const fragment = new URL(value).hash.slice(1);
  return fragment ? normalizedIdentifier(fragment) : undefined;
}

function hasIncompleteBody(document: Record<string, unknown>, body: string) {
  const raw = Array.isArray(document.unknown_block_ids) ? document.unknown_block_ids : [];
  return document.truncated === true || raw.length > 0
    || (typeof document.unknown_block_count === 'number' && document.unknown_block_count > 0) || /<unknown\b/i.test(body);
}

// 응답이 명시한 잘린 하위 트리만 조회하고, 본문 자리 표시자와 일대일로 대응할 때만 복원한다.
async function restoreBody({ document, body, read, seen, pageIdentifier }: {
  document: Record<string, unknown>; body: string; read: Reader; seen: Set<string>; pageIdentifier: string;
}): Promise<{ body?: string; failure?: BodyFailure; recovered: number }> {
  if (!hasIncompleteBody(document, body)) return { body, recovered: 0 };
  const raw = Array.isArray(document.unknown_block_ids) ? document.unknown_block_ids : [];
  const identifiers = new Set(raw.flatMap((value) => typeof value === 'string' ? blockReference({ value, pageIdentifier }) ?? [] : []));
  const markers = [...body.matchAll(/<unknown\b[^>]*?(?:\/>|>[\s\S]*?<\/unknown\s*>)/gi)].map((matched) => {
    const value = matched[0].match(/\b(?:url|block[-_]id|id)\s*=\s*["']([^"']+)["']/i)?.[1];
    return { index: matched.index, text: matched[0], identifier: value ? blockReference({ value, pageIdentifier }) : undefined };
  });
  if (!identifiers.size || identifiers.size !== raw.length || markers.length !== identifiers.size
      || (typeof document.unknown_block_count === 'number' && document.unknown_block_count !== identifiers.size)
      || new Set(markers.map((marker) => marker.identifier)).size !== identifiers.size
      || markers.some((marker) => !marker.identifier || !identifiers.has(marker.identifier) || seen.has(marker.identifier))
      || seen.size + identifiers.size > 50) return { failure: 'truncated', recovered: 0 };
  for (const identifier of identifiers) seen.add(identifier);
  let position = 0;
  let recovered = 0;
  const segments: string[] = [];
  for (const marker of markers) {
    const identifier = marker.identifier!;
    const result = await read('notion-fetch', { id: identifier });
    if (result.failure) return { failure: result.failure, recovered };
    const subtree = result.payloads.find((item) => {
      const kind = resultObject(item.metadata)?.type ?? item.type ?? item.object;
      if (typeof kind === 'string' && ['page', 'database', 'view', 'database_view', 'data_source', 'data-source', 'dataSource'].includes(kind)) return false;
      const address = parseSource(item.url);
      if (address && address.pageIdentifier !== pageIdentifier) return false;
      const idMatches = typeof item.id === 'string' && blockReference({ value: item.id, pageIdentifier }) === identifier;
      const anchorMatches = typeof item.url === 'string' && blockReference({ value: item.url, pageIdentifier }) === identifier;
      return idMatches || anchorMatches;
    });
    const content = subtree && documentContent(subtree);
    if (!subtree || content === undefined) return { failure: 'truncated', recovered };
    const child = await restoreBody({ document: subtree, body: content, read, seen, pageIdentifier });
    if (child.body === undefined) return { failure: child.failure ?? 'truncated', recovered: recovered + child.recovered };
    segments.push(body.slice(position, marker.index), child.body);
    position = marker.index + marker.text.length;
    recovered += child.recovered + 1;
  }
  return { body: segments.join('') + body.slice(position), recovered };
}

// 목록에서 받은 페이지 ID만 조회하고, 응답 URL이 같은 페이지를 가리킬 때만 본문을 채택한다.
async function readBody({ member, read, restore = true }: { member: Member; read: Reader; restore?: boolean }): Promise<{
  note?: ReadingInputNote; failure?: BodyFailure; formatFailure?: BodyFormatFailure; recovered?: number;
}> {
  const response = await read('notion-fetch', { id: member.identifier });
  if (response.failure) return { failure: response.failure };
  let identityMatched = false;
  for (const document of response.payloads) {
    const documentAddress = document.url ?? document.page_url;
    const returnedAddress = parseSource(documentAddress);
    const returnedId = typeof document.id === 'string' ? normalizedIdentifier(document.id) : undefined;
    if (returnedId && returnedId !== member.identifier) continue;
    const rowAddress = parseSource(member.row.url ?? member.row.page_url ?? member.row.pageUrl ?? resultObject(member.row.page)?.url);
    const address = returnedAddress ?? (documentAddress === undefined && returnedId === member.identifier ? rowAddress : undefined);
    if (address?.pageIdentifier !== member.identifier || (!restore && address.viewIdentifier)) continue;
    const kind = resultObject(document.metadata)?.type ?? document.type ?? document.object;
    if (!restore && typeof kind === 'string' && ['database', 'view', 'database_view', 'data_source', 'data-source', 'dataSource'].includes(kind)) continue;
    identityMatched = true;
    const text = typeof document.text === 'string' ? document.text : '';
    const original = documentContent(document);
    if (original === undefined) continue;
    // 질문에서 고른 페이지 ID 이외의 하위 블록을 추가로 조회하지 않는다.
    if (!restore && hasIncompleteBody(document, original)) return { failure: 'truncated' };
    const { body, failure, recovered } = restore
      ? await restoreBody({ document, body: original, read, seen: new Set([member.identifier]), pageIdentifier: member.identifier })
      : { body: original, failure: undefined, recovered: 0 };
    if (failure || body === undefined) return { failure: failure ?? 'truncated', recovered };
    // 표의 텍스트 칸(감상·한 줄 평 등)에 적힌 내용을 '이름: 값' 줄로 본문 앞에 붙인다. 본문이 빈 페이지는 이 줄들이 본문이 된다.
    // 인용 검증은 이렇게 합친 본문을 기준으로 한다. 날짜는 기존 규칙대로 속성과 원래 본문에서 찾는다.
    const combined = [propertyText({ document, text }), body.trim()].filter(Boolean).join('\n\n');
    if (!combined) return { failure: 'empty', recovered };
    const title = [document.title, member.row.title, resultObject(member.row.page)?.title]
      .find((value): value is string => typeof value === 'string' && Boolean(value.trim()))?.trim().slice(0, 160);
    return { note: { identifier: member.identifier, address: address.address, title, sourceIdentifiers: member.sourceIdentifiers,
      ...findNoteDate({ document, row: member.row, text, body }), body: combined }, recovered };
  }
  return { failure: 'response-format', formatFailure: identityMatched ? 'body-field-unrecognized'
    : response.payloads.length ? 'identity-unconfirmed' : 'no-payload' };
}

// 질문은 검증된 최근 노트의 본문만 다시 읽는다. 페이지당 한 번 호출하고 실패한 노트는 근거에서 제외한다.
export async function readQuestionNotes({ client, signal, selected, onProgress }: {
  client: Client; signal: AbortSignal; selected: ReadNote[]; onProgress?: (processed: number, note?: ReadNote) => void;
}) {
  const read = createReader({ client, signal, retry: false });
  const notes: ReadingInputNote[] = [];
  for (const [index, stored] of selected.entries()) {
    signal.throwIfAborted();
    const { note } = await readBody({ read, restore: false, member: {
      identifier: stored.identifier, sourceIdentifiers: stored.sourceIdentifiers, row: { url: stored.address },
    } });
    if (note) {
      // 목록 속성에서 확인했던 날짜는 같은 페이지 본문에 날짜가 없을 때 사용한다.
      if (!note.date && stored.dateEvidence) {
        note.date = stored.date;
        note.dateEvidence = stored.dateEvidence;
      }
      notes.push(note);
    }
    // 읽기 실패도 한 건의 시도를 완료한 것이므로 처리 수에 포함한다.
    signal.throwIfAborted();
    onProgress?.(index + 1, note);
  }
  return notes;
}

// 소스가 겹쳐도 본문은 한 번만 읽고 모든 출처를 남긴다.
export async function readNotionNotes({ client, sources, signal, status }: {
  client: Client; sources: Source[]; signal: AbortSignal; status: ReadingStatus;
}) {
  const members = new Map<string, Member>();
  const read = createReader({ client, signal });
  const sourceResults = sources.map((source): ReadingSource => {
    const excluded = readingExclusion({ ...source, isViewLink: Boolean(source.viewIdentifier), readsDefaultView: readsChosenView(source) });
    return { identifier: source.identifier, listed: 0, listComplete: false, tabScopeUnverified: !excluded, issues: excluded ? [excluded] : [] };
  });
  let toolCursor: string | undefined;
  const toolCursors = new Set<string>();
  let queryTool;
  do {
    const tools = await client.listTools(toolCursor ? { cursor: toolCursor } : undefined, { timeout: 12_000, signal });
    queryTool = tools.tools.find((tool) => tool.name === 'notion-query-data-sources');
    toolCursor = tools.nextCursor;
    if (!toolCursor || toolCursors.has(toolCursor)) break;
    toolCursors.add(toolCursor);
  } while (!queryTool);
  const queryAsText = resultObject(queryTool?.inputSchema.properties?.data)?.type === 'string';
  for (const [index, source] of sources.entries()) {
    signal.throwIfAborted();
    const summary = sourceResults[index];
    if (!summary.tabScopeUnverified) continue;
    if (!queryTool) { summary.issues.push('list-incomplete'); continue; }
    try {
      // 보기 주소·표의 첫 번째 보기·사용자가 고른 표들의 보기를 차례로 읽고, 모두 끝까지 읽었을 때만 목록 완료로 본다.
      const inView = new Set<string>();
      let complete = true;
      for (const viewAddress of sourceViewAddresses(source)) {
        complete = await enumerateView({ source, viewAddress, inView, summary, members, read, queryAsText, report: (listed) => { status.listed = listed; } }) && complete;
      }
      summary.listComplete = complete;
      if (!complete) summary.issues.push('list-incomplete');
    } catch (error) {
      signal.throwIfAborted();
      if (needsAuthorization(error)) throw error;
      summary.issues.push('list-incomplete');
    }
  }
  status.phase = 'body';
  status.total = members.size;
  const bodyReport: BodyReadingReport = { failures: {}, recoveredSubtrees: 0 };
  const formatFailures: Partial<Record<BodyFormatFailure, number>> = {};
  status.bodyReport = bodyReport;
  const notes: ReadingInputNote[] = [];
  const sourcesById = new Map(sourceResults.map((source) => [source.identifier, source]));
  for (const member of members.values()) {
    signal.throwIfAborted();
    let failure: BodyFailure | undefined;
    try {
      const { note, failure: reason, formatFailure, recovered } = await readBody({ member, read });
      if (note) notes.push(note);
      failure = reason;
      bodyReport.recoveredSubtrees += recovered ?? 0;
      if (formatFailure) {
        formatFailures[formatFailure] = (formatFailures[formatFailure] ?? 0) + 1;
        bodyReport.formatFailures = formatFailures;
      }
    } catch (error) {
      signal.throwIfAborted();
      if (needsAuthorization(error)) throw error;
      failure = requestFailure(error);
    }
    if (failure) {
      bodyReport.failures[failure] = (bodyReport.failures[failure] ?? 0) + 1;
      if (failure !== 'empty') {
        const issue: ReadingIssue = failure === 'rate-limited' ? 'rate-limited' : 'body-incomplete';
        for (const identifier of member.sourceIdentifiers) sourcesById.get(identifier)?.issues.push(issue);
      }
    }
    status.processed++;
  }
  return { notes, sources: sourceResults.map((source) => ({ ...source, issues: [...new Set(source.issues)] })) };
}
