import { setTimeout as wait } from 'node:timers/promises';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { needsAuthorization } from './notion-client';
import { readingExclusion } from './reading-contract';
import type { ReadNote, ReadingIssue, ReadingSource, ReadingStatus } from './reading-contract';
import { normalizedIdentifier, parseSource, readToolPayloads, resultObject } from './source';
import type { Source } from './source';

type Member = { identifier: string; sourceIdentifiers: string[]; row: Record<string, unknown> };
export type ReadingInputNote = ReadNote & { body: string };
type Reader = ReturnType<typeof createReader>;

const readTiming = globalThis as typeof globalThis & { aboutMeNextReadingCall?: number };
const interval = 550;
const maximumRetryDelay = 30_000;

// 공식 조회 도구만 순차적으로 호출하고 한 번의 짧은 제한 오류만 재시도한다.
function createReader({ client, signal }: { client: Client; signal: AbortSignal }) {
  return async function read(name: 'notion-fetch' | 'notion-query-data-sources', args: Record<string, unknown>) {
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      const now = Date.now();
      const scheduled = Math.max(now, readTiming.aboutMeNextReadingCall ?? now);
      readTiming.aboutMeNextReadingCall = scheduled + interval;
      await wait(scheduled - now, undefined, { signal });
      const response = await client.callTool({ name, arguments: args }, undefined, { signal, timeout: 12_000 });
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
      if (!limited || attempt > 0 || delay === undefined || delay > maximumRetryDelay) {
        return { issue: limited ? 'rate-limited' as const : undefined, payloads: [] };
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
async function enumerateView({ source, summary, members, read, report, queryAsText }: {
  source: Source; summary: ReadingSource; members: Map<string, Member>; read: Reader;
  report: (listed: number) => void; queryAsText: boolean;
}) {
  const cursors = new Set<string>();
  const inView = new Set<string>();
  let cursor: string | undefined;
  let missingRow = false;
  for (;;) {
    const data = { mode: 'view', view_url: source.address, page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) };
    const result = await read('notion-query-data-sources', { data: queryAsText ? JSON.stringify(data) : data });
    if (result.issue) summary.issues.push(result.issue);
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
      summary.listComplete = page.has_more === false && !missingRow;
      break;
    }
    if (typeof page.next_cursor !== 'string' || !page.next_cursor || cursors.has(page.next_cursor)) break;
    cursor = page.next_cursor;
    cursors.add(cursor);
  }
  if (!summary.listComplete) summary.issues.push('list-incomplete');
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

// 목록에서 받은 페이지 ID만 조회하고, 응답 URL이 같은 페이지를 가리킬 때만 본문을 채택한다.
async function readBody({ member, read }: { member: Member; read: Reader }): Promise<{ note?: ReadingInputNote; issue?: ReadingIssue }> {
  const response = await read('notion-fetch', { id: member.identifier });
  if (response.issue) return { issue: response.issue };
  for (const document of response.payloads) {
    const address = parseSource(document.url);
    if (address?.pageIdentifier !== member.identifier) continue;
    const returnedId = typeof document.id === 'string' ? normalizedIdentifier(document.id) : undefined;
    if (returnedId && returnedId !== member.identifier) continue;
    const text = typeof document.text === 'string' ? document.text : '';
    const body = text.match(/<content\b[^>]*>([\s\S]*?)<\/content>/i)?.[1]?.trim();
    if (!body || document.truncated === true || (typeof document.unknown_block_count === 'number' && document.unknown_block_count > 0)
      || (Array.isArray(document.unknown_block_ids) && document.unknown_block_ids.length > 0) || /<unknown\b/i.test(body)) continue;
    return { note: { identifier: member.identifier, address: address.address, sourceIdentifiers: member.sourceIdentifiers,
      ...findNoteDate({ document, row: member.row, text, body }), body } };
  }
  return { issue: 'body-incomplete' };
}

// 소스가 겹쳐도 본문은 한 번만 읽고 모든 출처를 남긴다.
export async function readNotionNotes({ client, sources, signal, status }: {
  client: Client; sources: Source[]; signal: AbortSignal; status: ReadingStatus;
}) {
  const members = new Map<string, Member>();
  const read = createReader({ client, signal });
  const sourceResults = sources.map((source): ReadingSource => {
    const excluded = readingExclusion({ ...source, isViewLink: Boolean(source.viewIdentifier) });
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
      await enumerateView({ source, summary, members, read, queryAsText, report: (listed) => { status.listed = listed; } });
    } catch (error) {
      signal.throwIfAborted();
      if (needsAuthorization(error)) throw error;
      summary.issues.push('list-incomplete');
    }
  }
  status.phase = 'body';
  status.total = members.size;
  const notes: ReadingInputNote[] = [];
  const sourcesById = new Map(sourceResults.map((source) => [source.identifier, source]));
  for (const member of members.values()) {
    signal.throwIfAborted();
    try {
      const { note, issue } = await readBody({ member, read });
      if (note) notes.push(note);
      if (issue) for (const identifier of member.sourceIdentifiers) sourcesById.get(identifier)?.issues.push(issue);
    } catch (error) {
      signal.throwIfAborted();
      if (needsAuthorization(error)) throw error;
      for (const identifier of member.sourceIdentifiers) sourcesById.get(identifier)?.issues.push('body-incomplete');
    }
    status.processed++;
  }
  return { notes, sources: sourceResults.map((source) => ({ ...source, issues: [...new Set(source.issues)] })) };
}
