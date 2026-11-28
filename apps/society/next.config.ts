import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Native modules must run in the Node.js runtime, not be bundled by Next.
  serverExternalPackages: ['pg', '@node-rs/argon2'],
};

export default nextConfig;
