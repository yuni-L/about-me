import type { NextConfig } from 'next';

const devHost = process.env.ABOUT_ME_DEV_HOST?.trim();
// 외부 공개 주소(ngrok 등)로 개발 서버를 열 때 그 호스트의 개발 자원 요청을 허용한다.
const publicOrigin = process.env.ABOUT_ME_PUBLIC_ORIGIN?.trim();
const publicHost = publicOrigin && URL.canParse(publicOrigin) ? new URL(publicOrigin).hostname : undefined;
const devOrigins = [devHost, publicHost].filter((host): host is string => Boolean(host));

const nextConfig: NextConfig = {
  // The provider's short-lived OAuth code and state arrive in the callback query.
  logging: { incomingRequests: { ignore: [/\/api\/notion\/callback/] } },
  allowedDevOrigins: devOrigins.length ? devOrigins : undefined,
};

export default nextConfig;
