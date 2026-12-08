// 면접관용 둘러보기 데이터를 만든다. Notion을 부르지 않고 지어낸 독서노트(notes.json)를 입력으로
// 기존 발견 생성기와 질문 생성기를 그대로 실행해, 서버 검증을 통과한 결과만 이 폴더에 저장한다.
// 실행(실제 Claude 호출, 비용 발생): node --env-file=<ANTHROPIC_API_KEY가 든 파일> app/notion/demo/generate.mjs [discoveries|answers|all]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { registerHooks } from 'node:module';

const demoDirectory = new URL('./', import.meta.url);
const appDirectory = new URL('../../', import.meta.url).href;

// 앱 서버 모듈의 확장자 없는 import를 Node에서 해석한다(테스트 도우미와 같은 방식).
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(appDirectory) && specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
      return nextResolve(specifier + '.ts', context);
    }
    return nextResolve(specifier, context);
  },
});

const { createClaudeDiscoveryGenerator } = await import('../discovery-generator.ts');
const { createClaudeQuestionGenerator } = await import('../answer-generator.ts');

// 둘러보기에서 물어볼 질문. 각각 글·비교표·타임라인 형식이 나올 만한 질문이다.
const questions = [
  { expected: 'text', question: '요즘 내가 일과 쉼에 대해 가장 자주 하는 생각은 뭐야?' },
  { expected: 'comparison', question: '「아침 다섯 시의 약속」을 읽을 때와 「느슨한 계획표」를 읽을 때 내 생각을 비교해 줘.' },
  { expected: 'timeline', question: 'SF 소설을 읽는 내 관점은 시간에 따라 어떻게 바뀌었어?' },
];

const readJson = (name) => JSON.parse(readFileSync(new URL(name, demoDirectory), 'utf8'));
const writeJson = (name, value) => writeFileSync(new URL(name, demoDirectory), JSON.stringify(value, null, 2) + '\n');

// 지어낸 노트를 실제 읽기 결과와 같은 모양(ReadNote + 본문)으로 바꾼다. 주소는 예약 도메인의 가짜 주소다.
const notes = readJson('notes.json').notes.map((note) => ({
  identifier: note.identifier,
  address: 'https://example.com/about-me-demo/' + note.identifier,
  title: note.title,
  date: note.date,
  dateEvidence: 'property',
  sourceIdentifiers: ['demo-source'],
  body: note.body,
}));
const byId = new Map(notes.map((note) => [note.identifier, note]));

// 실패하면 한 번만 다시 실행한다. 두 번째도 실패하면 그대로 멈춘다.
async function once(label, run) {
  for (let attempt = 1; ; attempt++) {
    try {
      return { value: await run(), attempts: attempt };
    } catch (error) {
      console.error(`${label} 실패(${attempt}회): ${error?.message ?? error}`);
      if (attempt === 2) throw error;
    }
  }
}

const addUsage = (left, right) => !left ? right : !right ? left
  : { inputTokens: left.inputTokens + right.inputTokens, outputTokens: left.outputTokens + right.outputTokens };

async function generateDiscoveries() {
  const generator = createClaudeDiscoveryGenerator();
  const { value, attempts } = await once('발견 분석', () => generator.generate({ notes, signal: AbortSignal.timeout(600_000) }));
  writeJson('discoveries.json', { generatedAt: new Date().toISOString(), model: value.model, usage: value.usage, attempts, discoveries: value.discoveries });
  console.log('발견', value.discoveries.length, '건', JSON.stringify(value.usage));
}

// 실제 질문 흐름과 같이 제목·날짜·발견 제목 단서로 노트를 고른 뒤, 고른 노트 본문으로 답한다.
async function generateAnswers() {
  const { discoveries } = readJson('discoveries.json');
  const hints = new Map();
  for (const discovery of discoveries) {
    for (const { noteId } of discovery.evidence) hints.set(noteId, [...(hints.get(noteId) ?? []), discovery.title]);
  }
  const candidates = notes.map(({ identifier, date, title }) => ({ identifier, date, title, hints: hints.get(identifier) ?? [] }));
  const generator = createClaudeQuestionGenerator();
  const answers = [];
  for (const { question, expected } of questions) {
    const selection = await once('노트 선택: ' + expected, () => generator.selectNotes({ question, candidates, signal: AbortSignal.timeout(600_000) }));
    const selected = selection.value.identifiers.flatMap((identifier) => byId.get(identifier) ?? []);
    const answered = await once('답변: ' + expected, () => generator.answer({
      question, signal: AbortSignal.timeout(600_000),
      notes: selected.map(({ identifier, address, date, title, body }) => ({ identifier, address, date, title, body })),
    }));
    const usage = addUsage(selection.value.usage, answered.value.usage);
    answers.push({ question, expected, selected: selection.value.identifiers, answer: answered.value.answer, usage, attempts: selection.attempts + answered.attempts - 1 });
    console.log(expected, '→', answered.value.answer.format, JSON.stringify(usage));
  }
  writeJson('answers.json', { generatedAt: new Date().toISOString(), answers });
}

const stage = process.argv[2] ?? 'all';
if (stage === 'discoveries' || stage === 'all') await generateDiscoveries();
if (stage === 'answers' || stage === 'all') {
  if (!existsSync(new URL('discoveries.json', demoDirectory))) throw new Error('discoveries.json이 먼저 필요해요.');
  await generateAnswers();
}
