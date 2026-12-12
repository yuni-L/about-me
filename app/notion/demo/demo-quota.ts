import { randomBytes } from 'node:crypto';

// 예시 둘러보기 자유 질문의 비용 제한. 브라우저(쿠키)마다 하루 5번, 접속 주소(IP)마다 하루 20번, 서버 전체 하루 100번.
// 쿠키를 지우거나 보내지 않으면 브라우저 횟수는 새로 차지만, 접속 주소 한도가 한 곳에서 전체 횟수를 다 쓰지 못하게 막는다.
// 서버 메모리에만 세므로 서버를 다시 시작하면 처음부터 센다.
export const demoBrowserLimit = 5;
export const demoClientLimit = 20;
export const demoDailyLimit = 100;
export const demoCookie = 'about-me-demo';
export const demoLimitMessage = '예시 질문 횟수를 다 썼어요. 내 노션을 연결하면 계속 물어볼 수 있어요';
const browserIdPattern = /^[a-f0-9]{32}$/;

type QuotaState = { day: string; total: number; browsers: Map<string, number>; clients: Map<string, number> };
export type DemoRequester = { browserId?: string; clientKey: string };
// 개발 서버가 모듈을 다시 불러와도 같은 카운터를 쓰도록 전역에 둔다.
const store = globalThis as typeof globalThis & { aboutMeDemoQuota?: QuotaState };

// 날짜는 서울 기준으로 바꾼다.
const today = (now: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(now);

function state(now = Date.now()) {
  const day = today(now);
  if (store.aboutMeDemoQuota?.day !== day) store.aboutMeDemoQuota = { day, total: 0, browsers: new Map(), clients: new Map() };
  return store.aboutMeDemoQuota;
}

// 쿠키 값이 이 기능이 만든 형식일 때만 브라우저 ID로 쓴다.
export function demoBrowserId(value?: string) {
  return value && browserIdPattern.test(value) ? value : undefined;
}

export function newDemoBrowserId() {
  return randomBytes(16).toString('hex');
}

// 요청의 접속 주소. 터널·프록시를 거치면 Next가 채운 X-Forwarded-For의 첫 주소를 쓴다.
export function demoClientKey(headers: Headers) {
  return headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

// 이 브라우저가 오늘 더 물을 수 있는 횟수(접속 주소·전체 남은 횟수보다 많을 수 없다).
export function demoRemaining({ browserId, clientKey }: DemoRequester, now?: number) {
  const current = state(now);
  const browserUsed = browserId ? current.browsers.get(browserId) ?? 0 : 0;
  const clientUsed = current.clients.get(clientKey) ?? 0;
  return Math.max(0, Math.min(demoBrowserLimit - browserUsed, demoClientLimit - clientUsed, demoDailyLimit - current.total));
}

// 질문을 받기 전에 한 번 차감한다. 남은 횟수가 없으면 차감하지 않고 거절한다.
export function takeDemoQuestion({ browserId, clientKey }: Required<DemoRequester>, now?: number) {
  if (demoRemaining({ browserId, clientKey }, now) <= 0) return { ok: false as const };
  const current = state(now);
  current.total += 1;
  current.browsers.set(browserId, (current.browsers.get(browserId) ?? 0) + 1);
  current.clients.set(clientKey, (current.clients.get(clientKey) ?? 0) + 1);
  return { ok: true as const, remaining: demoRemaining({ browserId, clientKey }, now) };
}

// 서버·Claude 실패로 답을 주지 못한 질문의 차감을 돌려주고 남은 횟수를 알려 준다. 날짜가 바뀌었으면 이미 초기화됐으므로 그대로 둔다.
export function refundDemoQuestion({ browserId, clientKey }: Required<DemoRequester>, now?: number) {
  const current = state(now);
  const browserUsed = current.browsers.get(browserId) ?? 0;
  const clientUsed = current.clients.get(clientKey) ?? 0;
  if (browserUsed > 0 && clientUsed > 0 && current.total > 0) {
    current.total -= 1;
    current.browsers.set(browserId, browserUsed - 1);
    current.clients.set(clientKey, clientUsed - 1);
  }
  return demoRemaining({ browserId, clientKey }, now);
}

// 테스트에서만 쓴다.
export function resetDemoQuota() {
  store.aboutMeDemoQuota = undefined;
}
