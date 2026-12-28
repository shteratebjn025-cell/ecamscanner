import { AuthProvider } from '@/components/auth/AuthProvider';

// Tampilan aplikasi dirancang mobile-first: lebar dibatasi seperti ponsel.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <div className="max-w-md mx-auto">{children}</div>
    </AuthProvider>
  );
}
