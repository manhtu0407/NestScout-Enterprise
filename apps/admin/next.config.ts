import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'export',
  devIndicators: false,
  poweredByHeader: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
