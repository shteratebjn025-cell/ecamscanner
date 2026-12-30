'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, FileText, Wrench, Settings } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

const NAV_ITEMS = [
  { href: '/app', label: 'Home', icon: Home },
  { href: '/documents', label: 'Documents', icon: FileText },
  { href: '/tools', label: 'Tools', icon: Wrench },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export default function BottomNav() {
  const pathname = usePathname();

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 bg-white/90 backdrop-blur border-t border-gray-200 safe-area-pb">
      <div className="flex items-stretch max-w-md mx-auto">
        {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href;
          return (
            <Link
              key={href}
              href={href}
              className={cn(
                'relative flex flex-1 flex-col items-center justify-center py-2 gap-0.5 active:scale-90',
                'transition-all duration-200',
                active ? 'text-blue-600' : 'text-gray-500',
              )}
            >
              {active && <span className="pop-in absolute top-0 h-0.5 w-8 rounded-full bg-blue-600" />}
              <Icon size={22} strokeWidth={active ? 2.5 : 1.8} className={cn('transition-transform duration-300', active && '-translate-y-0.5 scale-110')} />
              <span className="text-[10px] font-medium">{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
