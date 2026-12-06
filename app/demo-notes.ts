export type Note = {
  id: string;
  title: string;
  date: string;
  kind: string;
  tag: string;
  quote: string;
  self: string;
};

function virtualNote(id: string, title: string, date: string, kind: string, self: string, tag = '책 인용', quote = ''): Note {
  return { id, title, date, kind: date ? kind : '노트에서 날짜를 찾지 못함', self, tag, quote };
}

export const notes: Record<string, Note> = {
  n1: { id: 'n1', title: '작은 반복의 기술', date: '2023.02.14', kind: '노트에 적힌 날짜', tag: '책 인용', quote: '“반복은 의지가 아니라 설계의 결과다.”', self: '의지보다 환경을 먼저 바꿔야겠다. 책상 위 휴대폰부터 치웠다.' },
  n2: { id: 'n2', title: '기계와 일하는 법', date: '2023.06.02', kind: '노트에 적힌 날짜', tag: '책 인용', quote: '“자동화는 일자리를 줄이기보다 일을 바꾼다.”', self: '솔직히 AI가 내 일을 대체할까 봐 불안하다. 지금은 거리를 두고 싶다.' },
  n3: { id: 'n3', title: '느리게 읽기', date: '', kind: '노트에서 날짜를 찾지 못함', tag: '작성 주체 모호 · 관점 근거에서 제외', quote: '천천히 읽을 때 문장이 내 것이 된다.', self: '' },
  n4: { id: 'n4', title: '흩어진 주의력', date: '2024.04.19', kind: '노트에 적힌 날짜', tag: '책 인용', quote: '“주의력은 개인의 결함이 아니라 환경의 산물이다.”', self: '집중은 버티는 힘이 아니라 하루의 리듬을 짜는 문제다.' },
  n5: { id: 'n5', title: '생각의 동료', date: '2025.01.08', kind: '노트에 적힌 날짜', tag: '책 인용', quote: '“좋은 도구는 생각을 대신하지 않고 넓힌다.”', self: 'AI를 대체 위협보다 생각을 같이 정리하는 도구로 쓰고 있다. 초안은 AI에 맡기고 판단은 내가 한다.' },
  n7: virtualNote('n7', '도구의 시간', '2024.02.11', '노트에 적힌 날짜', '회의록 정리에 AI를 써 보니 생각보다 쓸 만했다.', '책 인용', '“도구는 쓰는 사람의 습관을 닮는다.”'),
  m1: virtualNote('m1', '깊게 일하는 하루', '2023.09.14', '노트에 적힌 날짜', '알림을 끄니 오전 두 시간이 통째로 남았다.'),
  m2: virtualNote('m2', '책상의 과학', '2024.01.22', '노트에 적힌 날짜', '조명과 의자를 바꾼 뒤 오후 집중이 덜 무너진다.'),
  m3: virtualNote('m3', '느슨한 루틴', '2024.08.03', '노트에 적힌 날짜', '매일 같은 시간에 시작하는 것만 지켜도 충분하다.'),
  m4: virtualNote('m4', '멈춤의 기술', '2024.11.30', '페이지 생성일 기준', '쉬는 시간도 일정에 넣어야 지켜진다.'),
  m5: virtualNote('m5', '조용한 사무실', '', '', '', '작성 주체 모호 · 관점 근거에서 제외', '소음은 생각을 잘게 자른다.'),
  m6: virtualNote('m6', '피드백의 기술', '2023.04.10', '노트에 적힌 날짜', '피드백은 빨리, 구체적으로 주는 게 서로 편하다.'),
  m7: virtualNote('m7', '함께 일하는 법', '2023.11.05', '노트에 적힌 날짜', '회의 전에 문서로 먼저 맞추면 회의가 짧아진다.'),
  m8: virtualNote('m8', '심리적 안전감', '2024.03.18', '노트에 적힌 날짜', '틀려도 괜찮다는 분위기가 질문을 늘린다.'),
  m9: virtualNote('m9', '리뷰 문화', '2024.09.27', '노트에 적힌 날짜', '리뷰를 칭찬과 제안으로 나누니 대화가 부드러워졌다.'),
  m10: virtualNote('m10', '팀의 언어', '2025.02.14', '페이지 생성일 기준', '같은 단어를 서로 다르게 쓰고 있었다는 걸 늦게 알았다.'),
  m11: virtualNote('m11', '처음 맡은 리드', '2024.06.09', '노트에 적힌 날짜', '결정을 미루는 게 팀을 더 힘들게 한다.'),
  m12: virtualNote('m12', '조용한 리더', '2025.03.02', '노트에 적힌 날짜', '말을 줄이고 질문을 늘리기로 했다.'),
};

export const demoTotal = 48;
export const excludedCount = 2;
export type Scenario = 'normal' | 'partial' | 'empty' | 'failure';
export type Coverage = 'normal' | 'partial';

export const timeline = [
  { id: 'n2', headline: '불안해서 거리를 둠' },
  { id: 'n7', headline: '회의록 정리에 써 봄' },
  { id: 'n5', headline: '초안은 AI, 판단은 내가' },
];
export const changePair = ['n2', 'n5'] as const;
export const workPair = ['n2', 'n4'] as const;

export const discoveries = {
  change: {
    title: 'AI를 ‘대체 위협’에서 ‘생각의 동료’로',
    ids: changePair,
    question: '그때 어떤 계기로 생각이 바뀌었어?',
  },
  interest: {
    title: '집중과 일하는 환경을 설계하는 법',
    ids: ['n1', 'n4', 'n3'],
    question: '이 관심사는 어떤 책에서 시작됐어?',
  },
};

export type Discovery = keyof typeof discoveries;

const unreadInPartial = new Set(['n7', 'm3', 'm9']);
const topicSeeds = [
  { key: 'focus', title: '집중과 일하는 환경', ids: ['n1', 'n4', 'n3', 'm1', 'm2', 'm3', 'm4', 'm5', 'n1'] },
  { key: 'collab', title: '협업과 피드백', ids: ['m6', 'm7', 'm8', 'm9', 'm10', 'm11', 'm8'] },
  { key: 'leadership', title: '리더십', ids: ['m11', 'm12', 'm8'] },
];

export type Topic = typeof topicSeeds[number];

export function isReadable(id: string, coverage: Coverage) {
  return coverage === 'normal' || !unreadInPartial.has(id);
}

export function coverageStats(coverage: Coverage) {
  const found = coverage === 'partial' ? 41 : demoTotal;
  return { found, read: found - excludedCount };
}

export function topicsFor(coverage: Coverage): Topic[] {
  return topicSeeds
    .map((topic) => ({
      ...topic,
      ids: [...new Set(topic.ids)]
        .filter((id) => isReadable(id, coverage))
        .sort((a, b) => (notes[a].date || '9999').localeCompare(notes[b].date || '9999')),
    }))
    .filter((topic) => topic.ids.length > 0)
    .sort((a, b) => b.ids.length - a.ids.length || a.title.localeCompare(b.title, 'ko'));
}

export const freeQuestions = [
  '예전과 최근에 AI를 어떻게 다르게 봤어?',
  '『기계와 일하는 법』과 『흩어진 주의력』에서 일에 대한 생각을 비교해줘',
  '올해 내 운동 기록은 어떻게 바뀌었어?',
];

export type Answer = 'timeline' | 'comparison' | 'insufficient' | 'change' | 'interest' | 'custom';

export function answerFor(question: string, discovery?: Discovery): Answer {
  if (discovery) return question === discoveries[discovery].question ? discovery : 'custom';
  if (question === freeQuestions[0]) return 'timeline';
  if (question === freeQuestions[1]) return 'comparison';
  if (question === freeQuestions[2]) return 'insufficient';
  return 'custom';
}
