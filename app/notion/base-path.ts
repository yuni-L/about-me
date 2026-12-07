// 앱을 도메인의 하위 경로(예: /about-me)에 띄울 때의 경로 접두어. 없으면 빈 문자열(루트).
// next.config가 ABOUT_ME_BASE_PATH를 정규화해 빌드 때 ABOUT_ME_APP_BASE_PATH로 서버·브라우저 코드에 함께 넣는다.
// next/link와 router 이동은 Next가 접두어를 붙이므로, 직접 만드는 주소(fetch·주소 표시줄·리다이렉트·쿠키 경로)에만 쓴다.
// 빌드된 코드에서는 아래 process.env 식이 값으로 바뀌고, 테스트에서는 호출할 때마다 환경 변수를 읽는다.
export function basePath() {
  return process.env.ABOUT_ME_APP_BASE_PATH ?? '';
}

// 앱 안 경로('/api/notion' 등)에 접두어를 붙인다.
export function appPath(path: string) {
  return basePath() + path;
}

// 쿠키 경로: 접두어가 있으면 그 경로 아래로만 보낸다.
export function cookiePath() {
  return basePath() || '/';
}

// 환경 변수 값을 Next basePath 형식(앞에 /, 끝에 / 없음, 루트면 빈 문자열)으로 맞춘다. 형식이 이상하면 루트로 둔다.
export function normalizeBasePath(value?: string) {
  const trimmed = value?.trim().replace(/\/+$/, '') ?? '';
  if (!trimmed) return '';
  const path = trimmed.startsWith('/') ? trimmed : '/' + trimmed;
  return /^(\/[A-Za-z0-9._~-]+)+$/.test(path) ? path : '';
}
