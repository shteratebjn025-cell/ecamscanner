import { AuthProvider } from '@/components/auth/AuthProvider';

// Lebar dan navigasi diatur AppShell per halaman (bottom bar / icon rail / sidebar).
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>;
}
