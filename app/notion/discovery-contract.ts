import type { AnswerView } from './question-contract';
import type { ConnectionSummary } from './source';
import { readingFindings } from './reading-contract';

export const discoveryIdPattern = /^[a-f0-9]{32}$/;
export type DiscoveryActions = { followUp: boolean; compare: boolean; noteCount: number; evidenceCount: number };
export type DiscoveryContext = { discoveryId: string; title: string; noteCount: number };
export type CompareResponse = { answer: Extract<AnswerView, { format: 'comparison' }> } | { message: string; connectionInvalidated?: boolean; discoveryUnavailable?: boolean };

// 서버가 현재 읽을 수 있다고 확인한 발견의 표시 정보만 화면에 넘긴다.
export function discoveryContext(summary: ConnectionSummary | undefined, discoveryId: string): DiscoveryContext | undefined {
  if (!discoveryIdPattern.test(discoveryId)) return;
  const result = summary?.latestReading;
  const actions = summary?.discoveryActions?.[discoveryId];
  if (!result || !actions?.followUp) return;
  const findings = readingFindings(result);
  const finding = findings.find((item) => item.discoveryId === discoveryId);
  if (finding) return { discoveryId, title: finding.title, noteCount: actions.noteCount };
}
