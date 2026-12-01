/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_PORTAL_DATA_SOURCE?: "api" | "yaml";
  readonly VITE_SAMPLE_LEDGER_URL?: string;
  readonly VITE_ICONIFY_API_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
