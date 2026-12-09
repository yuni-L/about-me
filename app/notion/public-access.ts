import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// 외부 공개 접속(ngrok 같은 터널)을 위한 출처 판정과 접속 비밀번호.
// 로컬 루프백 주소는 지금처럼 바로 열고, 설정한 공개 주소(ABOUT_ME_PUBLIC_ORIGIN)로 들어온 요청만 공개 출처로 인정한다.
// 비밀번호(ABOUT_ME_ACCESS_PASSWORD)가 설정돼 있으면 루프백이 아닌 모든 요청에 비밀번호를 요구한다.

const loopbackHost = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/;
const loopbackAddress = /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/;
export const accessCookie = 'about-me-access';
export const accessPath = '/__access';
const accessDays = 30;

// 설정된 공개 출처. https이고 경로·검색어·계정 정보가 없는 출처만 받는다(예: https://name.ngrok-free.app).
export function publicOrigin() {
  const configured = process.env.ABOUT_ME_PUBLIC_ORIGIN?.trim();
  if (!configured || !URL.canParse(configured)) return;
  const address = new URL(configured);
  if (address.protocol !== 'https:' || address.username || address.password || address.search || address.hash || (address.pathname !== '/' && address.pathname !== '')) return;
  return address.origin;
}

// 이 컴퓨터에서 직접 연 요청인지. Next가 채우는 전달 헤더까지 모두 루프백일 때만 그렇다고 본다.
// 터널이 Host를 localhost로 바꿔 넘겨도, 터널은 실제 접속 IP를 X-Forwarded-For에 덧붙이므로 루프백으로 오인하지 않는다.
export function isLoopbackRequest(headers: Headers) {
  const host = headers.get('host');
  if (!host || !loopbackHost.test(host)) return false;
  const forwardedHost = headers.get('x-forwarded-host');
  if (forwardedHost && forwardedHost !== host) return false;
  const forwardedFor = headers.get('x-forwarded-for');
  return !forwardedFor || forwardedFor.split(',').every((address) => loopbackAddress.test(address.trim()));
}

// 요청을 받은 앱의 출처. 루프백이면 그 http 출처, Host나 전달된 Host가 공개 출처와 정확히 같으면 공개 https 출처.
// 공개 출처와 다른 전달 헤더는 믿지 않고, 어느 쪽도 아니면 undefined(연결·질문 API가 거절한다).
export function appOrigin(request: { headers: Headers }) {
  const { headers } = request;
  if (isLoopbackRequest(headers)) {
    const address = 'http://' + headers.get('host');
    return URL.canParse(address) ? new URL(address).origin : undefined;
  }
  const origin = publicOrigin();
  if (!origin) return;
  const publicHost = new URL(origin).host;
  return headers.get('x-forwarded-host') === publicHost || headers.get('host') === publicHost ? origin : undefined;
}

// 브라우저가 Origin을 생략하거나 null로 보내면 Sec-Fetch-Site로 같은 출처인지 확인한다.
export function isSameOriginRequest(request: { headers: Headers }, expectedOrigin: string) {
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin') return false;
  if (origin === expectedOrigin) return true;
  return (!origin || origin === 'null') && fetchSite === 'same-origin';
}

export function isSecureOrigin(origin?: string) {
  return Boolean(origin?.startsWith('https://'));
}

// 접속 쿠키 값: 만료 시각과, 비밀번호로 서명한 그 시각. 비밀번호를 바꾸면 이전 쿠키는 모두 무효가 된다.
function accessSignature({ password, expiresAt }: { password: string; expiresAt: number }) {
  return createHmac('sha256', password).update('about-me-access:v1:' + expiresAt).digest('hex');
}

export function createAccessToken({ password, now = Date.now() }: { password: string; now?: number }) {
  const expiresAt = now + accessDays * 24 * 60 * 60 * 1000;
  return { value: expiresAt + '.' + accessSignature({ password, expiresAt }), maxAge: accessDays * 24 * 60 * 60 };
}

function sameText(left: string, right: string) {
  // 길이에 상관없이 같은 시간에 비교하도록 해시로 맞춘 뒤 비교한다.
  return timingSafeEqual(createHash('sha256').update(left).digest(), createHash('sha256').update(right).digest());
}

export function verifyAccessToken({ password, token, now = Date.now() }: { password: string; token?: string; now?: number }) {
  const [expires, signature] = token?.split('.') ?? [];
  const expiresAt = Number(expires);
  if (!signature || !Number.isSafeInteger(expiresAt) || expiresAt <= now) return false;
  return sameText(signature, accessSignature({ password, expiresAt }));
}

export function passwordMatches({ password, attempt }: { password: string; attempt: string }) {
  return sameText(attempt, password);
}

// 비밀번호를 입력한 뒤 돌아갈 앱 안 경로. 다른 사이트로 보내는 주소는 홈으로 바꾼다.
export function safeReturnPath(value: unknown) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\') && !value.startsWith(accessPath) ? value : '/';
}
