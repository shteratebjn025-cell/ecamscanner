import type { ComponentType } from 'react';
import type { ToolProps } from './types';
import {
  CompressTool, DeletePagesTool, MergeTool, PdfToImagesTool, ReorderTool, RotateTool, SplitTool,
} from './LegacyTools';
import ImageToPdfTool from './ImageToPdfTool';
import ExtractPagesTool from './ExtractPagesTool';
import PageNumbersTool from './PageNumbersTool';
import WatermarkTool from './WatermarkTool';
import CropPdfTool from './CropPdfTool';
import SignPdfTool from './SignPdfTool';
import RedactPdfTool from './RedactPdfTool';
import OcrPdfTool from './OcrPdfTool';
import { TOOL_META, type ToolMeta } from './meta';

export { CATEGORY_TABS } from './meta';
export type { ToolCategory, CategoryFilter } from './meta';

export interface ToolDefinition extends ToolMeta {
  Component: ComponentType<ToolProps>;
}

const COMPONENTS: Record<string, ComponentType<ToolProps>> = {
  'merge': MergeTool,
  'split': SplitTool,
  'extract': ExtractPagesTool,
  'rotate': RotateTool,
  'delete-pages': DeletePagesTool,
  'reorder': ReorderTool,
  'compress': CompressTool,
  'ocr': OcrPdfTool,
  'image-to-pdf': ImageToPdfTool,
  'pdf-to-images': PdfToImagesTool,
  'page-numbers': PageNumbersTool,
  'watermark': WatermarkTool,
  'crop': CropPdfTool,
  'sign': SignPdfTool,
  'redact': RedactPdfTool,
};

export const TOOLS: ToolDefinition[] = TOOL_META.map((m) => ({ ...m, Component: COMPONENTS[m.id] }));
