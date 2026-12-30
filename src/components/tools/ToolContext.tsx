'use client';
import { createContext, useContext } from 'react';
import type { ToolMeta } from '@/lib/pdf/registry';

export interface ToolContextValue {
  /** Tool yang sedang terbuka (kosong bila komponen dirender di luar /tools). */
  tool: ToolMeta | null;
  /** Buka tool lain tanpa kembali ke daftar (dipakai chaining). */
  openTool: ((id: string) => void) | null;
}

export const ToolContext = createContext<ToolContextValue>({ tool: null, openTool: null });

export function useToolContext(): ToolContextValue {
  return useContext(ToolContext);
}
