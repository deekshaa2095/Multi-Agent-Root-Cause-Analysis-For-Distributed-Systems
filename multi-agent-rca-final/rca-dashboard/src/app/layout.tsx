import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Multi-Agent RCA — Root Cause Analysis',
  description: 'Multi-Agent Consensus RCA for Distributed Systems — RNSIT BIS685',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
