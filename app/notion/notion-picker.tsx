import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { maximumNotionSearchLength, maximumSources } from './source';
import type { NotionSearchResult, SourceSummary } from './source';
import styles from './settings.module.css';

const initialQuery = '독서';

// 연결 확인 뒤 기본 검색을 한 번 실행하고, 선택한 결과를 기존 주소 추가 흐름으로 넘긴다.
export function NotionPicker({ ready, locked, sources, onSearch, onAdd }: {
  ready: boolean; locked: boolean; sources: SourceSummary[];
  onSearch: (request: { query: string; automatic?: boolean; onAccepted: (results: NotionSearchResult[]) => void }) => void;
  onAdd: (addresses: string[]) => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<NotionSearchResult[]>();
  const [selected, setSelected] = useState<string[]>([]);
  const automaticallySearched = useRef(false);
  useEffect(() => {
    if (!ready || locked || automaticallySearched.current) return;
    automaticallySearched.current = true;
    onSearch({ query: initialQuery, automatic: true, onAccepted: setResults });
  }, [ready, locked, onSearch]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || locked || !query.trim()) return;
    automaticallySearched.current = true;
    setResults(undefined);
    setSelected([]);
    onSearch({ query: query.trim(), onAccepted: setResults });
  }

  // 추가에 성공한 항목만 선택에서 비워 실패한 주소는 다시 제출할 수 있게 한다.
  useEffect(() => {
    const addedAddresses = new Set(sources.map(({ address }) => address));
    setSelected((current) => current.some((address) => addedAddresses.has(address))
      ? current.filter((address) => !addedAddresses.has(address)) : current);
  }, [sources]);

  const added = new Set(sources.map(({ address }) => address));
  const available = maximumSources - sources.length;
  const chosen = selected.filter((address) => !added.has(address));
  return <section className={styles.picker} aria-labelledby="notion-picker-heading">
    <h3 id="notion-picker-heading">내 노션에서 고르기</h3>
    <form className={styles.form} onSubmit={submit}>
      <label htmlFor="notion-search">Notion 검색어</label>
      <div className={styles.controls}>
        <input id="notion-search" type="search" maxLength={maximumNotionSearchLength} value={query}
          onChange={(event) => setQuery(event.target.value)} disabled={locked} />
        <button type="submit" disabled={!ready || locked || !query.trim()}>검색</button>
      </div>
    </form>
    {results?.length === 0 && <p className={styles.pickerEmpty} role="status">
      이 단어로 찾은 표가 없어요. 다른 단어로 검색하거나 주소로 직접 추가해 주세요.
    </p>}
    {Boolean(results?.length) && <>
      <ul className={styles.pickerResults} aria-label="Notion 검색 결과">
        {results?.map(({ title, address }) => {
          const alreadyAdded = added.has(address);
          const checked = chosen.includes(address);
          return <li key={address}>
            <label className={styles.pickerResult}>
              <input type="checkbox" checked={checked || alreadyAdded}
                disabled={locked || alreadyAdded || (!checked && chosen.length >= available)}
                onChange={(event) => setSelected(event.target.checked ? [...chosen, address] : chosen.filter((item) => item !== address))} />
              <span>{title}</span>
              {alreadyAdded && <small>추가됨</small>}
            </label>
          </li>;
        })}
      </ul>
      <button className={styles.primary} type="button" disabled={locked || !chosen.length || chosen.length > available}
        onClick={() => onAdd(chosen)}>선택한 {chosen.length}개 추가</button>
    </>}
  </section>;
}
