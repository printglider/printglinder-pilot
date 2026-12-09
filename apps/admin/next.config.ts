import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // The shared packages are TypeScript source with .ts imports (D-046): Next compiles them like app code (D-135).
  transpilePackages: ['@selfprint/api-contract', '@selfprint/domain'],
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: true,
  async headers() {
    // A panel that moves money must not be framed by another site (clickjacking).
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
