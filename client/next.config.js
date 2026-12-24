/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false, // no `X-Powered-By: Next.js`

  // Security headers on every page, static file and public asset, set here rather
  // than in nginx so they hold behind either nginx (container or bare metal) and
  // dodge nginx's add_header inheritance (a location with its own add_header drops
  // the server-level ones). The API sets its own set via helmet.
  // frame-ancestors 'none' in the CSP (middleware.ts) covers modern browsers;
  // X-Frame-Options covers the rest.
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        // The app uses only the clipboard (copy buttons), which this leaves alone.
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
      ],
    }];
  },
  env: {
    NEXT_PUBLIC_PRODUCT_VERSION: require('./package.json').version,
  },

  // next/image serves the file as-is instead of resizing it through
  // /_next/image. Two static local PNGs are the ONLY consumers (the 36 KB
  // wordmark in BrandLogo and the 40px sidebar icon) — ticket attachments use a
  // plain <img>. Optimizing those two is not worth sharp: a ~35 MB native
  // dependency whose absence, in `output: 'standalone'`, does not degrade but
  // THROWS — Next 14.2 answers every /_next/image request with a 500. sharp was
  // present in the dev node_modules but never in package-lock.json, so `npm ci`
  // in Containerfile.web never installed it and the images 500'd only in the pod.
  // Keeping the optimizer off removes the dependency and the drift together.
  images: { unoptimized: true },

  // Emit .next/standalone — a self-contained server with only the node_modules it
  // actually imports. The container image copies that instead of the full
  // dependency tree. Harmless on the bare-metal deploy, which keeps running
  // `next start` against .next as before.
  output: 'standalone',

  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001'}/api/:path*`,
      },
    ];
  },
};

module.exports = nextConfig;
