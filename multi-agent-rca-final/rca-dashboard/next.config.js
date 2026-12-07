/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return [
      {
        source: '/agent/:path*',
        destination: 'http://localhost:3003/:path*',
      },
    ];
  },
};

module.exports = nextConfig;
