import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import * as z from 'zod/v4';
import { maximumNotionSearchLength, parseSource, readToolPayloads, resultObject } from './source';
import type { NotionSearchResult } from './source';

export const notionSearchInput = z.strictObject({ action: z.literal('search'), query: z.string().max(maximumNotionSearchLength).trim().min(1) });
const searchPageSize = 20;

// 검색 응답의 HTTP 주소를 표준 주소로 바꾼다. 내부 데이터 소스는 응답에 실제 표 주소가 있을 때만 추가할 수 있다.
function searchSource(entry: Record<string, unknown>) {
  const address = typeof entry.url === 'string' ? entry.url.trim() : '';
  if (entry.type === 'data_source' && address.startsWith('collection://')) return parseSource(entry.database_url);
  return parseSource(address.replace(/^http:\/\//i, 'https://'));
}

// 승인된 워크스페이스에서 검색만 하고, 추가할 수 있는 표의 주소와 제목만 고른다.
export async function searchNotion({ client, query, signal }: { client: Client; query: string; signal?: AbortSignal }) {
  const response = await client.callTool({ name: 'notion-search', arguments: { query, page_size: searchPageSize } },
    undefined, { timeout: 12_000, signal });
  const list = readToolPayloads(response).flatMap((entry) => [entry, resultObject(entry.data), resultObject(entry.result)])
    .find((entry) => Array.isArray(entry?.results))?.results;
  if (!Array.isArray(list)) throw new Error('Notion search unavailable');

  const matches = new Map<string, NotionSearchResult>();
  for (const value of list) {
    const entry = resultObject(value);
    if (!entry || (entry.type !== 'database' && entry.type !== 'data_source')) continue;
    const source = searchSource(entry);
    const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, 160) : '';
    if (!source || !title || matches.has(source.address)) continue;
    matches.set(source.address, { title, address: source.address });
  }
  return [...matches.values()].slice(0, searchPageSize);
}
