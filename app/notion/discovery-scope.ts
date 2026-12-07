import { createHash } from 'node:crypto';
import { discoveryIdPattern } from './discovery-contract';
import type { DiscoveryActions } from './discovery-contract';
import type { Discovery, ReadNote, ReadingResult } from './reading-contract';
import type { NotionSession } from './session';
import { parseSource } from './source';

// 이전 저장 결과에도 목록 순서와 무관한 ID를 붙이고, 새 결과에는 같은 ID를 저장한다.
export function withDiscoveryIdentifiers(result: ReadingResult): ReadingResult {
  const identify = (finding: Discovery): Discovery => {
    if (finding.discoveryId && discoveryIdPattern.test(finding.discoveryId)) return finding;
    const evidence = [...new Set(finding.evidence.map(({ noteId }) => noteId))].sort();
    const discoveryId = createHash('sha256').update(JSON.stringify([finding.kind, finding.title.trim(), evidence]))
      .digest('hex').slice(0, 32);
    return { ...finding, discoveryId };
  };
  const findings = result.findings?.map(identify);
  return { ...result, findings: findings?.filter((finding, index) =>
    findings.findIndex(({ discoveryId }) => discoveryId === finding.discoveryId) === index),
  finding: result.finding && identify(result.finding) };
}

// 최근 성공 결과 중 현재도 접근 확인된 출처에 속하고 페이지 ID가 일치하는 노트만 후보가 된다.
export function questionScope({ result, session }: { result: ReadingResult; session: NotionSession }) {
  const readable = new Set(session.sources.filter(({ state }) => state === 'readable').map(({ identifier }) => identifier));
  return new Map(result.notes.filter(({ address, identifier, sourceIdentifiers }) => {
    const page = parseSource(address);
    return page?.pageIdentifier === identifier && !page.viewIdentifier
      && sourceIdentifiers.some((sourceIdentifier) => readable.has(sourceIdentifier));
  }).map((note) => [note.identifier, note]));
}

// 클라이언트가 보낸 ID에서 노트 목록을 신뢰하지 않고, 저장된 발견 근거와 현재 허용 범위를 교차한다.
export function discoveryScope({ result, session, discoveryId }: {
  result: ReadingResult; session: NotionSession; discoveryId: string;
}) {
  if (!discoveryIdPattern.test(discoveryId)) return;
  const finding = (result.findings ?? (result.finding ? [result.finding] : [])).find((item) => item.discoveryId === discoveryId);
  if (!finding) return;
  const scope = evidenceScope({ finding, scope: questionScope({ result, session }) });
  if (scope.size) return { finding, scope };
}

function evidenceScope({ finding, scope }: { finding: Discovery; scope: Map<string, ReadNote> }) {
  return new Map(finding.evidence.flatMap(({ noteId }) => {
    const note = scope.get(noteId);
    return note ? [[noteId, note] as const] : [];
  }));
}

// 가장 이른 시점과 가장 늦은 시점이 모두 확인될 때만 비교 후보를 고른다.
export function comparisonPair({ finding, scope }: { finding: Discovery; scope: Map<string, ReadNote> }) {
  if (finding.kind !== 'shift') return;
  const dated = [...scope.values()].filter((note): note is ReadNote & { date: string } =>
    Boolean(note.dateEvidence && note.date && /^\d{4}-\d{2}-\d{2}$/.test(note.date)));
  dated.sort((left, right) => left.date.localeCompare(right.date) || left.identifier.localeCompare(right.identifier));
  const first = dated[0];
  const last = dated.at(-1);
  if (first && last && first.date !== last.date) return [first, last] as const;
}

// 홈 카드의 동작 가능 여부는 쓰이는 노트와 같은 기준으로 판단한다.
export function discoveryActions({ result, session }: { result: ReadingResult; session: NotionSession }) {
  const scope = questionScope({ result, session });
  const findings = result.findings ?? (result.finding ? [result.finding] : []);
  const visibleNotes = new Set(result.notes.map(({ identifier }) => identifier));
  const actions: Record<string, DiscoveryActions> = {};
  for (const finding of findings) {
    if (!finding.discoveryId) continue;
    const evidence = evidenceScope({ finding, scope });
    // 막대는 지금 표시하는 분석 결과의 고유 근거, 이어 묻기는 지금 다시 읽을 수 있는 근거를 센다.
    const evidenceCount = new Set(finding.evidence.map(({ noteId }) => noteId).filter((noteId) => visibleNotes.has(noteId))).size;
    actions[finding.discoveryId] = { followUp: evidence.size > 0, compare: Boolean(comparisonPair({ finding, scope: evidence })),
      noteCount: evidence.size, evidenceCount };
  }
  return actions;
}
