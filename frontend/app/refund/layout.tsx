import type { Metadata } from 'next';

// A private, one-time link from an email: never in search results.
export const metadata: Metadata = {
  title: 'Hoàn tiền | Vietix',
  robots: { index: false, follow: false },
};

export default function RefundLayout({ children }: { children: React.ReactNode }) {
  return children;
}
