'use client';

// 🌟 رأيك بتجربتك داخل التطبيق — النموذج مشتركٌ مع رابط واتساب (/f/<token>): components/experience/ExperienceForm.tsx
import { Suspense } from 'react';
import ExperienceForm from '@/components/experience/ExperienceForm';

export default function ExperiencePage() {
  return (
    <Suspense fallback={<div className="min-h-screen" />}>
      <ExperienceForm />
    </Suspense>
  );
}
