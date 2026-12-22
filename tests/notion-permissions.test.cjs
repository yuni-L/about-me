const assert = require('node:assert/strict');
const { registerHooks } = require('node:module');
const { test } = require('node:test');

// Next.js와 같은 확장자 없는 프로젝트 import를 Node 테스트에서도 해석한다.
const projectPrefix = new URL('../app/notion/', require('node:url').pathToFileURL(__filename)).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(projectPrefix) && specifier.startsWith('.') && !specifier.endsWith('.ts')) {
      return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
});
const { summarizeSession } = require('../app/notion/session.ts');
hooks.deregister();

test('모든 출처의 권한이 거절된 노트와 그 발견만 응답에서 제외한다', () => {
  const notes = [
    { identifier: 'denied', sourceIdentifiers: ['first'] },
    { identifier: 'denied-twice', sourceIdentifiers: ['first', 'second'] },
    { identifier: 'shared', sourceIdentifiers: ['first', 'allowed'] },
    { identifier: 'allowed', sourceIdentifiers: ['allowed'] },
  ];
  const findings = notes.map(({ identifier }) => ({ title: identifier, evidence: [{ noteId: identifier }] }));
  const sources = [
    { identifier: 'first', state: 'unavailable' },
    { identifier: 'second', state: 'unavailable' },
    { identifier: 'allowed', state: 'readable' },
  ];
  const latestReading = { notes, findings, sources, finding: findings[0] };
  const visible = summarizeSession({ latestReading, sources, tokens: {} }).latestReading;

  assert.deepEqual(visible.notes.map(({ identifier }) => identifier), ['shared', 'allowed']);
  assert.deepEqual(visible.findings.map(({ title }) => title), ['shared', 'allowed']);
  assert.equal(visible.finding, undefined);
  assert.equal(latestReading.notes.length, 4);
  assert.equal(latestReading.findings.length, 4);
});
