import type { NextConfig } from 'next';

const devHost = process.env.ABOUT_ME_DEV_HOST?.trim();

const nextConfig: NextConfig = {
  allowedDevOrigins: devHost ? [devHost] : undefined,
};

export default nextConfig;
