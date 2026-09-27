/** A stored file produced by an agent tool (QA recording, screenshot, report), as returned by `GET /assets`. */
export interface Asset {
  id: string;
  productId: string | null;
  runId: string | null;
  taskId: string | null;
  toolInvocationId: string | null;
  kind: "video" | "image" | "report" | "log";
  name: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  metadata: { test?: string; file?: string; status?: string; durationMs?: number; [k: string]: unknown };
  createdAt: string;
}

/** Same-origin URL that streams the asset through the dashboard's authenticated proxy. */
export const assetUrl = (id: string) => `/api/assets/${id}`;
