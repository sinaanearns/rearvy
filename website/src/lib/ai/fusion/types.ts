export type VisualLayoutAnalysis = {
  layoutType?:
    | "dashboard"
    | "landing"
    | "ecommerce"
    | "form"
    | "document"
    | "component"
    | "mobile_app"
    | "general";
  components?: string[];
  colorPalette?: {
    primary?: string;
    background?: string;
    text?: string;
    accents?: string[];
  };
  visibleText?: string[];
  extractedCodeHints?: string[];
  summary: string;
};

export type DocumentOcrAnalysis = {
  documentType?:
    | "invoice"
    | "receipt"
    | "spreadsheet"
    | "report"
    | "form"
    | "contract"
    | "general";
  tables?: Array<{
    title?: string;
    headers: string[];
    rows: string[][];
  }>;
  keyValues?: Record<string, string>;
  rawText: string;
};

export type FusionEnrichmentResult = {
  visualContext?: string | null;
  ocrContext?: string | null;
  enrichedSystemPromptAddition?: string | null;
};
