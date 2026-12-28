import { Suspense } from 'react';
import type { Metadata } from 'next';
import LoginView from './LoginView';

export const metadata: Metadata = {
  title: 'Masuk — ECamScanner',
  description: 'Masuk dengan Google untuk sinkronisasi cloud dan workspace tim di ECamScanner.',
};

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginView />
    </Suspense>
  );
}
