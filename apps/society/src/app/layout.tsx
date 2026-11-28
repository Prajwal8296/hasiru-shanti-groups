import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: { default: 'Hasiru Shanti ERP', template: '%s | Hasiru Shanti ERP' },
};

/** Minimal root layout; Task 6 adds the Tailwind stylesheet import here. */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
