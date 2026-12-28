export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      documents: {
        Row: {
          id: string;
          user_id: string | null;
          org_id: string | null;
          user_session: string;
          name: string;
          page_count: number;
          thumbnail_url: string | null;
          storage_mode: string;
          tags: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          org_id?: string | null;
          user_session?: string;
          name: string;
          page_count: number;
          thumbnail_url?: string | null;
          storage_mode?: string;
          tags?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string | null;
          org_id?: string | null;
          name?: string;
          page_count?: number;
          thumbnail_url?: string | null;
          storage_mode?: string;
          tags?: string[];
          updated_at?: string;
        };
      };
      document_pages: {
        Row: {
          id: string;
          document_id: string;
          page_index: number;
          image_url: string;
          filter: string;
          rotation: number;
          width: number;
          height: number;
          ocr_status: string;
          ocr_text: string;
          corners_json: string | null;
          original_image_url: string | null;
          processed_image_url: string | null;
          enhancement_settings_json: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          document_id: string;
          page_index: number;
          image_url: string;
          filter: string;
          rotation: number;
          width: number;
          height: number;
          ocr_status?: string;
          ocr_text?: string;
          corners_json?: string | null;
          original_image_url?: string | null;
          processed_image_url?: string | null;
          enhancement_settings_json?: string | null;
          created_at?: string;
        };
        Update: {
          page_index?: number;
          image_url?: string;
          filter?: string;
          rotation?: number;
          ocr_status?: string;
          ocr_text?: string;
          corners_json?: string | null;
          original_image_url?: string | null;
          processed_image_url?: string | null;
          enhancement_settings_json?: string | null;
        };
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
  };
}
