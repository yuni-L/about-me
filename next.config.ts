import type { NextConfig } from 'next';
import { normalizeBasePath } from './app/notion/base-path';

const devHost = process.env.ABOUT_ME_DEV_HOST?.trim();
// 외부 공개 주소(ngrok 등)로 개발 서버를 열 때 그 호스트의 개발 자원 요청을 허용한다.
const publicOrigin = process.env.ABOUT_ME_PUBLIC_ORIGIN?.trim();
const publicHost = publicOrigin && URL.canParse(publicOrigin) ? new URL(publicOrigin).hostname : undefined;
const devOrigins = [devHost, publicHost].filter((host): host is string => Boolean(host));

// 도메인의 하위 경로에 띄울 때의 접두어(예: /about-me). 빌드 때 정해지므로 바꾸면 다시 빌드한다.
const basePath = normalizeBasePath(process.env.ABOUT_ME_BASE_PATH);

const nextConfig: NextConfig = {
  basePath: basePath || undefined,
  // 직접 만드는 주소(fetch·리다이렉트·쿠키 경로)가 같은 접두어를 쓰도록 서버·브라우저 코드에 함께 넣는다.
  env: { ABOUT_ME_APP_BASE_PATH: basePath },
  // The provider's short-lived OAuth code and state arrive in the callback query.
  logging: { incomingRequests: { ignore: [/\/api\/notion\/callback/] } },
  allowedDevOrigins: devOrigins.length ? devOrigins : undefined,
};

export default nextConfig;
