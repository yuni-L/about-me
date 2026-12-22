const assert = require('node:assert/strict');
const { registerHooks } = require('node:module');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');

const projectPrefix = new URL('../app/notion/', pathToFileURL(__filename)).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(projectPrefix) && specifier.startsWith('.') && !specifier.endsWith('.ts')) {
      return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
});
const { comparisonPair, discoveryActions, discoveryScope, withDiscoveryIdentifiers } = require('../app/notion/discovery-scope.ts');
hooks.deregister();

const note = (key, date, source) => {
  const identifier = key.repeat(32);
  return { identifier, address: 'https://www.notion.so/' + identifier, date, dateEvidence: 'body', sourceIdentifiers: [source] };
};
const first = note('a', '2023-01-01', 'active');
const middle = note('b', '2024-01-01', 'active');
const last = note('c', '2025-01-01', 'active');
const outside = note('d', '2026-01-01', 'removed');
const finding = { kind: 'shift', title: '도구를 보는 관점', summary: '가상 발견',
  evidence: [middle, first, last, outside].map(({ identifier }) => ({ noteId: identifier })) };

test('발견 ID는 근거 순서나 중복 표기가 달라져도 같고, 예전 단일 발견도 읽는다', () => {
  const legacy = withDiscoveryIdentifiers({ finding }).finding;
  const reordered = withDiscoveryIdentifiers({ findings: [{ ...finding, evidence: finding.evidence.slice().reverse().concat(finding.evidence[0]) }] }).findings[0];
  assert.match(legacy.discoveryId, /^[a-f0-9]{32}$/);
  assert.equal(legacy.discoveryId, reordered.discoveryId);
});

test('이어 묻기와 비교는 현재 접근 가능하며 해당 발견의 근거인 기록만 쓴다', () => {
  const other = note('e', '2022-01-01', 'active');
  const result = withDiscoveryIdentifiers({ notes: [first, middle, last, outside, other], findings: [finding] });
  const discoveryId = result.findings[0].discoveryId;
  const session = { sources: [{ identifier: 'active', state: 'readable' }] };
  const scoped = discoveryScope({ result, session, discoveryId });
  assert.deepEqual([...scoped.scope.keys()].sort(), [first.identifier, middle.identifier, last.identifier]);
  assert.deepEqual(comparisonPair(scoped), [first, last]);
  assert.deepEqual(discoveryActions({ result, session })[discoveryId], { followUp: true, compare: true, noteCount: 3, evidenceCount: 4 });
  assert.equal(discoveryScope({ result, session, discoveryId: '0'.repeat(32) }), undefined);
});

test('막대 건수는 같은 노트를 중복 집계하지 않고 오래된 결과에 실제로 포함된 노트만 센다', () => {
  const missing = note('e', '2027-01-01', 'active');
  const result = withDiscoveryIdentifiers({ notes: [first, outside], findings: [{
    ...finding, kind: 'interest', evidence: [{ noteId: first.identifier }, { noteId: first.identifier },
      { noteId: outside.identifier }, { noteId: missing.identifier }],
  }] });
  const session = { sources: [{ identifier: 'active', state: 'readable' }] };
  const { discoveryId } = result.findings[0];
  assert.deepEqual(discoveryActions({ result, session })[discoveryId], {
    followUp: true, compare: false, noteCount: 1, evidenceCount: 2,
  });
});
