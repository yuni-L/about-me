const assert = require('node:assert/strict');
const { test } = require('node:test');
const { formatStaleReadingBadge } = require('../app/notion/format.ts');

test('분석 배지는 서울 시각으로 24시간 일곱 번이 온전히 지난 시점부터 표시한다', () => {
  const finishedAt = '2026-12-01T00:30:00+09:00';
  assert.equal(formatStaleReadingBadge(finishedAt, new Date('2026-12-07T23:30:00+09:00')), undefined);
  assert.equal(formatStaleReadingBadge(finishedAt, new Date('2026-12-08T00:29:59.999+09:00')), undefined);
  assert.equal(formatStaleReadingBadge(finishedAt, new Date('2026-12-08T00:30:00+09:00')), '분석한 지 7일');
  assert.equal(formatStaleReadingBadge(finishedAt, new Date('2026-12-09T15:15:00+09:00')), '분석한 지 8일');
});
