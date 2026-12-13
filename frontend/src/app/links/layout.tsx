import type { Metadata, Viewport } from 'next';

// 🔗 صفحة الروابط العامّة — رابط بايو إنستغرام والقناة والريل. بلا تسجيل دخول.
//    صورة المعاينة (og.jpg) تظهر حين يُلصق الرابط في واتساب أو إنستغرام.
export const metadata: Metadata = {
  metadataBase: new URL('https://club.masaros.net'),
  title: 'نادي المافيا · كلّ الروابط',
  description: 'العيلة بتستنّاك على واتساب: الدون ولوتشيا وسالفو. ومعهم دخول اللاعبين والتطبيق والليالي الجاية.',
  openGraph: {
    title: 'نادي المافيا · كلّ الروابط',
    description: 'دخول اللاعبين، التطبيق، الألعاب الجاية، وأرقام العيلة على واتساب.',
    images: [{ url: '/links/og.jpg', width: 1200, height: 630 }],
    locale: 'ar_JO',
    type: 'website',
  },
};

export const viewport: Viewport = { themeColor: '#070605', width: 'device-width', initialScale: 1 };

// خطّ الأسماء (رقعة) كما في الستوري والريل — الباقي محمَّل من التخطيط العامّ
export default function LinksLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Aref+Ruqaa:wght@700&display=swap" />
      {children}
    </>
  );
}
