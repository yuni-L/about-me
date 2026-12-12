import type { AnswerNote, AnswerView, QuestionNote } from '../question-contract';
import type { Discovery, ReadNote, ReadingResult } from '../reading-contract';
import notesFile from './notes.json';
import discoveriesFile from './discoveries.json';
import answersFile from './answers.json';

// '예시 독서노트로 둘러보기'(/demo)가 쓰는 저장된 데이터. 세션·Notion·Claude를 부르지 않고 이 폴더의 파일만 읽는다.
// notes.json은 지어낸 독서노트, discoveries.json·answers.json은 generate.mjs로 실제 분석·질문을 한 번 돌려 서버 검증을 통과한 결과다.

type DemoNote = { identifier: string; title: string; date: string; body: string };
export type DemoQuestion = { question: string; answer: AnswerView };
export type DemoComparison = Extract<AnswerView, { format: 'comparison' }>;
export type DemoData = { result: ReadingResult; questions: DemoQuestion[]; comparisons: Record<string, DemoComparison> };

const notes = notesFile.notes as DemoNote[];
const byId = new Map(notes.map((note) => [note.identifier, note]));

// 예시 노트에는 열 수 있는 원문이 없으므로 주소를 비워 두어 화면이 원문 링크를 그리지 않게 한다.
const noAddress = '';

// 노트 본문에서 [인용]·[내 생각] 같은 구획의 글을 꺼낸다.
function section(body: string, name: string) {
  const start = body.indexOf('[' + name + ']');
  if (start < 0) return '';
  const rest = body.slice(start + name.length + 2);
  const end = rest.indexOf('\n[');
  return (end < 0 ? rest : rest.slice(0, end)).trim();
}

const bookTitle = (note: DemoNote) => note.title.split(' — ')[0];
const answerNote = (note: DemoNote): AnswerNote => ({ id: note.identifier, address: noAddress, title: note.title, date: note.date });

// 변화 발견의 근거 비교: 실제 비교 화면처럼 첫 시점과 마지막 시점의 노트를 고르되, 모델을 부르지 않고 노트에 적힌 글을 그대로 나란히 놓는다.
function comparisonOf(discovery: Discovery): DemoComparison | undefined {
  const dated = discovery.evidence.flatMap((item) => byId.get(item.noteId) ?? []).sort((left, right) => left.date.localeCompare(right.date));
  const pair = [dated[0], dated[dated.length - 1]];
  if (dated.length < 2 || pair[0].date === pair[1].date) return;
  return {
    format: 'comparison', insufficient: false,
    summary: ['두 시점의 노트를 나란히 놓았어요. 표의 내용은 노트에 적힌 글을 그대로 옮긴 거예요.'],
    citations: [],
    columns: pair.map((note) => ({ label: note.date.slice(0, 7).replace('-', '.') + ' ' + bookTitle(note), note: note.identifier })),
    rows: [
      { aspect: '책', cells: pair.map((note) => note.title) },
      { aspect: '옮긴 인용', cells: pair.map((note) => section(note.body, '인용')) },
      { aspect: '내 생각', cells: pair.map((note) => section(note.body, '내 생각')) },
    ],
    notes: pair.map(answerNote),
  };
}

// 화면 계약(ReadingResult·AnswerView)과 같은 모양으로 바꾼다. 발견마다 표시용 ID를 붙이고 답변의 원문 주소는 비운다.
export function demoData(): DemoData {
  const findings = (discoveriesFile.discoveries as Discovery[]).map((discovery, index) => ({ ...discovery, discoveryId: 'demo-' + (index + 1) }));
  const result: ReadingResult = {
    finishedAt: discoveriesFile.generatedAt,
    partial: false,
    listed: notes.length,
    notes: notes.map((note) => ({ identifier: note.identifier, address: noAddress, title: note.title, date: note.date, dateEvidence: 'property', sourceIdentifiers: ['demo-source'] })),
    sources: [],
    findings,
  };
  const questions = answersFile.answers.map(({ question, answer }) => {
    const view = answer as AnswerView;
    return { question, answer: { ...view, notes: view.notes.map((note) => ({ ...note, address: noAddress })) } as AnswerView };
  });
  const comparisons: Record<string, DemoComparison> = {};
  for (const finding of findings) {
    const comparison = finding.kind === 'shift' ? comparisonOf(finding) : undefined;
    if (comparison) comparisons[finding.discoveryId] = comparison;
  }
  return { result, questions, comparisons };
}

// 예시 자유 질문의 노트 출처. 질문 파이프라인에 Notion 대신 넣는 허용 범위·발견·본문이다(서버에서만 쓴다).
export function demoQuestionSource() {
  const { result } = demoData();
  const scope = new Map<string, ReadNote>(result.notes.map((note) => [note.identifier, note]));
  const bodies = new Map(notes.map((note) => [note.identifier, note.body]));
  const readNote = (note: ReadNote): QuestionNote => ({ identifier: note.identifier, address: noAddress, date: note.date, title: note.title, body: bodies.get(note.identifier) ?? '' });
  return { scope, findings: result.findings ?? [], readNote };
}
