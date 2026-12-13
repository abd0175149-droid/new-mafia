import type { Metadata, Viewport } from 'next';

// 🔗 صفحة الروابط العامّة — رابط بايو إنستغرام والقناة والريل. بلا تسجيل دخول.
//    صورة المعاينة (og.jpg) تظهر حين يُلصق الرابط في واتساب أو إنستغرام.
export const metadata: Metadata = {
  metadataBase: new URL('https://club.masaros.net'),
  title: 'نادي المافيا · كلّ الروابط',
  description: 'دخول اللاعبين، التطبيق، الألعاب الجاية، وأرقام العيلة على واتساب: الدون ولوتشيا وسالفو.',
  openGraph: {
    title: 'نادي المافيا · كلّ الروابط',
    description: 'دخول اللاعبين، التطبيق، الألعاب الجاية، وأرقام العيلة على واتساب.',
    images: [{ url: '/links/og.jpg', width: 1200, height: 630 }],
    locale: 'ar_JO',
    type: 'website',
  },
};

export const viewport: Viewport = { themeColor: '#070605', width: 'device-width', initialScale: 1 };

export default function LinksLayout({ children }: { children: React.ReactNode }) {
  return children;
}
