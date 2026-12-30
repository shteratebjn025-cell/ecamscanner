import { FileText, History, Home, Settings, Wrench, type LucideIcon } from 'lucide-react';

export interface NavItem {
  href: string;
  /** Label pendek (bottom bar, icon rail). */
  label: string;
  /** Label panjang (sidebar desktop). */
  longLabel: string;
  icon: LucideIcon;
}

export const NAV_HOME: NavItem     = { href: '/app',       label: 'Beranda', longLabel: 'Beranda',       icon: Home };
export const NAV_DOCS: NavItem     = { href: '/documents', label: 'Dokumen', longLabel: 'Dokumen Saya',  icon: FileText };
export const NAV_TOOLS: NavItem    = { href: '/tools',     label: 'Tools',   longLabel: 'Semua Tools',   icon: Wrench };
export const NAV_HISTORY: NavItem  = { href: '/riwayat',   label: 'Riwayat', longLabel: 'Riwayat Scan',  icon: History };
export const NAV_SETTINGS: NavItem = { href: '/settings',   label: 'Setelan', longLabel: 'Pengaturan',    icon: Settings };

/** Menu utama (tanpa Pengaturan, yang ditempatkan di bawah). */
export const MAIN_NAV: NavItem[] = [NAV_HOME, NAV_DOCS, NAV_TOOLS, NAV_HISTORY];

export function isNavActive(pathname: string | null, href: string): boolean {
  const p = pathname ?? '';
  return p === href || p.startsWith(`${href}/`);
}
