export const metadata = { title: 'بنجو النادي', robots: { index: false, follow: false } };

export default function BingoLayout({ children }: { children: React.ReactNode }) {
  return <div dir="rtl">{children}</div>;
}
