'use client';
import { AlertTriangle } from 'lucide-react';
import Modal from './Modal';
import Button from './Button';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Gunakan `variant="danger"` untuk aksi destruktif (hapus). Default: `"primary"`. */
  variant?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Modal konfirmasi tunggal yang konsisten untuk seluruh aplikasi.
 * Menggantikan semua `window.confirm()` agar tampilan seragam dan bisa dikustomisasi.
 */
export default function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Ya, lanjutkan',
  cancelLabel = 'Batal',
  variant = 'primary',
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  return (
    <Modal open={open} onClose={onCancel} title={title}>
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-500">
            <AlertTriangle size={18} />
          </span>
          <p className="text-sm text-gray-600 leading-relaxed pt-1.5">{message}</p>
        </div>
        <div className="flex gap-2">
          <Button
            variant={variant}
            size="md"
            className="flex-1"
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
          <Button
            variant="ghost"
            size="md"
            className="flex-1"
            onClick={onCancel}
          >
            {cancelLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
