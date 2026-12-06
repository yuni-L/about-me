import type { NextConfig } from 'next';

const devHost = process.env.ABOUT_ME_DEV_HOST?.trim();

const nextConfig: NextConfig = {
  // The provider's short-lived OAuth code and state arrive in the callback query.
  logging: { incomingRequests: { ignore: [/\/api\/notion\/callback/] } },
  allowedDevOrigins: devHost ? [devHost] : undefined,
};

export default nextConfig;
