import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

const config: NextConfig = {
  output: 'export',
  devIndicators: false,
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default function nextConfig(phase: string): NextConfig {
  const target = process.env.NEXT_PUBLIC_ADMIN_TARGET;
  return phase === PHASE_DEVELOPMENT_SERVER && (target === 'canary' || target === 'production')
    ? { ...config, distDir: '.next/cache/admin-' + target }
    : config;
}
