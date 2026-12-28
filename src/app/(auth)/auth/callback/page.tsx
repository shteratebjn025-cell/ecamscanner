import { Suspense } from 'react';
import CallbackView from './CallbackView';

export default function AuthCallbackPage() {
  return (
    <Suspense fallback={null}>
      <CallbackView />
    </Suspense>
  );
}
