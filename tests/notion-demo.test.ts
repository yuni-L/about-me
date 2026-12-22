// 예시 둘러보기(/demo): 화면이 쓰는 모듈에 세션·Notion·Claude 호출 경로가 없고, 저장된 데이터가 화면 계약을 지키는지 확인한다.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('../', import.meta.url));

// 정적 import를 따라가며 /demo 화면이 닿는 앱 모듈과 외부 패키지를 모은다(type 전용 import는 실행되지 않으므로 뺀다).
function moduleGraph(entry: string) {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/^import\s+(type\s+)?[^'"]*?from\s+['"]([^'"]+)['"]/gm)) {
      if (match[1]) continue;
      const specifier = match[2];
      if (!specifier.startsWith('.')) { packages.add(specifier); continue; }
      const base = resolve(dirname(file), specifier);
      const found = [base, base + '.ts', base + '.tsx'].find((candidate) => existsSync(candidate) && !candidate.endsWith('.css'));
      if (found && /\.(ts|tsx)$/.test(found)) visit(found);
    }
  };
  visit(join(repository, entry));
  return { files: [...files].map((file) => file.slice(repository.length)), packages: [...packages] };
}

test('/demo 화면은 세션·Notion·Claude 호출 모듈에 닿지 않는다', () => {
  const { files, packages } = moduleGraph('app/(archive)/demo/page.tsx');
  assert.ok(files.includes('app/notion/demo/demo-data.ts') && files.includes('app/notion/discovery-home.tsx'));
  const forbidden = ['session', 'session-storage', 'notion-client', 'notion-search', 'discovery-generator', 'answer-generator',
    'reading-runtime', 'question-runtime', 'comparison-runtime', 'home-summary', 'connection-actions'];
  assert.deepEqual(files.filter((file) => forbidden.some((name) => file === 'app/notion/' + name + '.ts')), []);
  assert.deepEqual(packages.filter((name) => name.startsWith('@anthropic-ai/') || name.startsWith('@modelcontextprotocol/')), []);
});

test('예시 데이터: 발견·비교·질문이 화면 계약을 지키고 원문 주소가 없다', async () => {
  const { demoData } = await import('../app/notion/demo/demo-data.ts');
  const { result, questions, comparisons } = demoData();
  assert.equal(result.notes.length, 24);
  assert.ok(result.notes.every((note) => note.address === '' && note.date));
  const findings = result.findings ?? [];
  assert.deepEqual(findings.map((finding) => finding.kind), ['interest', 'interest', 'interest', 'shift', 'shift']);
  const noteIds = new Set(result.notes.map((note) => note.identifier));
  assert.ok(findings.every((finding) => finding.evidence.every((item) => noteIds.has(item.noteId))));
  // 변화 발견마다 서로 다른 두 시점의 노트 글을 비교표로 만든다.
  const shiftIds = findings.filter((finding) => finding.kind === 'shift').map((finding) => finding.discoveryId!);
  assert.deepEqual(Object.keys(comparisons).sort(), shiftIds.sort());
  for (const comparison of Object.values(comparisons)) {
    assert.equal(comparison.columns.length, 2);
    assert.notEqual(comparison.notes[0].date, comparison.notes[1].date);
    assert.ok(comparison.rows.every((row) => row.cells.length === 2 && row.cells.every(Boolean)));
  }
  assert.deepEqual(questions.map(({ answer }) => answer.format), ['text', 'comparison', 'timeline']);
  assert.ok(questions.every(({ answer }) => !answer.insufficient && answer.notes.every((note) => note.address === '')));
});

// 예시 질문 화면과 API는 Claude 질문 파이프라인은 쓰되, 사용자 세션·Notion 연결 모듈에는 닿지 않는다.
test('/demo/ask 화면과 예시 질문 API는 세션·Notion 모듈에 닿지 않는다', () => {
  const notionModules = ['session', 'session-storage', 'notion-client', 'notion-search', 'reading-runtime', 'question-runtime', 'home-summary', 'http', 'connection-actions'];
  for (const entry of ['app/(archive)/demo/ask/page.tsx', 'app/api/demo/ask/route.ts']) {
    const { files, packages } = moduleGraph(entry);
    assert.deepEqual(files.filter((file) => notionModules.some((name) => file === 'app/notion/' + name + '.ts')), [], entry);
    assert.deepEqual(packages.filter((name) => name.startsWith('@modelcontextprotocol/')), [], entry);
  }
  assert.ok(moduleGraph('app/api/demo/ask/route.ts').files.includes('app/notion/question-pipeline.ts'));
});
