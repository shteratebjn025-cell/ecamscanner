/**
 * Isi formulir PDF (AcroForm), seluruhnya di browser.
 * Mendukung kolom teks, kotak centang, tombol radio, dropdown, dan daftar pilihan.
 * Formulir XFA dan tanda tangan digital tidak didukung.
 */
import {
  PDFCheckBox, PDFDropdown, PDFDocument, PDFOptionList, PDFRadioGroup, PDFSignature, PDFTextField,
  type PDFField,
} from 'pdf-lib';
import { PdfToolError } from './errors';

export type FormFieldType = 'text' | 'checkbox' | 'radio' | 'dropdown' | 'list' | 'other';

export interface FormFieldInfo {
  name: string;
  type: FormFieldType;
  value: string | boolean | string[];
  options: string[];
  multiline: boolean;
  maxLength: number | null;
  readOnly: boolean;
}

export type FormValues = Record<string, string | boolean | string[]>;

function describe(field: PDFField): FormFieldInfo {
  const base = { name: field.getName(), options: [] as string[], multiline: false, maxLength: null as number | null, readOnly: field.isReadOnly() };
  if (field instanceof PDFTextField) {
    return { ...base, type: 'text', value: field.getText() ?? '', multiline: field.isMultiline(), maxLength: field.getMaxLength() ?? null };
  }
  if (field instanceof PDFCheckBox) return { ...base, type: 'checkbox', value: field.isChecked() };
  if (field instanceof PDFRadioGroup) return { ...base, type: 'radio', value: field.getSelected() ?? '', options: field.getOptions() };
  if (field instanceof PDFDropdown) return { ...base, type: 'dropdown', value: field.getSelected()[0] ?? '', options: field.getOptions() };
  if (field instanceof PDFOptionList) return { ...base, type: 'list', value: field.getSelected(), options: field.getOptions() };
  return { ...base, type: 'other', value: '' };
}

export async function readFormFields(bytes: Uint8Array): Promise<FormFieldInfo[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.getForm().getFields()
    .filter((f) => !(f instanceof PDFSignature))
    .map(describe)
    .filter((f) => f.type !== 'other');
}

export async function fillForm(
  bytes: Uint8Array,
  values: FormValues,
  flatten: boolean,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const form = doc.getForm();
  for (const [name, value] of Object.entries(values)) {
    let field: PDFField;
    try {
      field = form.getField(name);
    } catch {
      continue;
    }
    if (field.isReadOnly()) continue;
    if (field instanceof PDFTextField) {
      const text = String(value);
      const max = field.getMaxLength();
      if (max !== undefined && text.length > max) {
        throw new PdfToolError(`Kolom "${name}" maksimal ${max} karakter.`);
      }
      field.setText(text === '' ? undefined : text);
    } else if (field instanceof PDFCheckBox) {
      if (value) field.check(); else field.uncheck();
    } else if (field instanceof PDFRadioGroup) {
      if (value) field.select(String(value)); else field.clear();
    } else if (field instanceof PDFDropdown) {
      if (value) field.select(String(value)); else field.clear();
    } else if (field instanceof PDFOptionList) {
      const picked = Array.isArray(value) ? value : [String(value)];
      if (picked.length) field.select(picked); else field.clear();
    }
  }
  try {
    if (flatten) form.flatten();
    return await doc.save();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/WinAnsi|cannot encode|encode/i.test(msg)) {
      throw new PdfToolError('Isian mengandung karakter yang tidak didukung font formulir (misalnya emoji atau huruf non-Latin). Gunakan huruf Latin dan angka.');
    }
    throw err;
  }
}
