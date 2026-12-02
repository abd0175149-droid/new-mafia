'use client';

// 🔗 التقييم برابطٍ شخصيّ من واتساب — بلا تسجيل دخول (خارج /player عمداً: تخطيطُه يحوّل غير المسجّل للدخول).
//    الرمز يفتح حملةً واحدة للاعبٍ واحد (backend/src/routes/experience-link.routes.ts).
import { Suspense } from 'react';
import { useParams } from 'next/navigation';
import ExperienceForm from '@/components/experience/ExperienceForm';

export default function FeedbackLinkPage() {
  const p = useParams();
  const token = String((Array.isArray(p?.token) ? p.token[0] : p?.token) || '');
  return (
    <main className="min-h-screen bg-black text-white">
      <Suspense fallback={<div className="min-h-screen" />}>
        <ExperienceForm linkToken={token} />
      </Suspense>
    </main>
  );
}
