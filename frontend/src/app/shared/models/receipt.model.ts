import type { AiJobDiagnosticTraceEvent } from './ai-queue.model';
import type { LineDiscount } from './shopping.model';

/**
 * Los tickets leidos por IA (HOGARIA-SPEC ## 12aj), la hermana de `shopping.model.ts`.
 *
 * A diferencia de la foto de la estanteria, aqui no hay OCR: el modelo mira la imagen o el
 * PDF del ticket y devuelve la estructura JSON directamente. Lo que viaja por el cable es el
 * pipeline —queued → analyzing → review → confirmed | failed | stopped— y las lineas van
 * llegando poco a poco mientras el modelo las suelta, para que la pantalla ensene lo que va
 * analizando en vez de un circulo de carga mudo.
 */

export type ReceiptStatus = 'queued' | 'analyzing' | 'review' | 'confirmed' | 'failed' | 'stopped';

export type ReceiptFileKind = 'png' | 'jpeg' | 'webp' | 'pdf';

export interface ReceiptOffer {
  buy: number;
  take: number;
}

/** Una linea del ticket: TODO editable durante la revision (## 12aj). */
export interface ReceiptItem {
  id: string;
  name: string;
  quantity: number;
  unit: string | null;
  /** Clave del catalogo de la despensa (pantry_categories), no la seccion del carrito. */
  category: string;
  priceMinor: number | null;
  offer: ReceiptOffer | null;
  /** Descuento promocional directo; excluyente con `offer` y solo informativo en tickets. */
  discount: LineDiscount | null;
  note: string | null;
  confidence: number;
}

/** Another receipt of the home that looks like this one. */
export interface DuplicateReceipt {
  id: string;
  store: string | null;
  purchaseDate: string | null;
  totalMinor: number | null;
  similarity: number;
}

export interface Receipt {
  id: string;
  status: ReceiptStatus;
  store: string | null;
  storeAddress?: string | null;
  storeLatitude?: number | null;
  storeLongitude?: number | null;
  storeAttribution?: string | null;
  storeAttributionUrl?: string | null;
  purchaseDate: string | null;
  currency: string | null;
  totalMinor: number | null;
  notes: string | null;
  fileUrl: string;
  fileKind: ReceiptFileKind;
  files: { url: string; kind: ReceiptFileKind }[];
  fileName: string | null;
  error: string | null;
  warnings: string[];
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  items: number;
  duplicate?: DuplicateReceipt | null;
  archivedAsDuplicate?: boolean;
}

export interface ReceiptDetail extends Receipt {
  lines: ReceiptItem[];
  job: ReceiptJob | null;
}

export type ReceiptJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'stopped';

/** Un trabajo de la cola local de IA: lo que el icono de la cabecera ensena. */
export interface ReceiptJob {
  id: string;
  status: ReceiptJobStatus;
  attempts: number | null;
  max_attempts: number | null;
  error_code: string | null;
  created_at: string | null;
  /** Allowlisted provider diagnostics for the latest background attempt. */
  provider_response_id?: string | null;
  provider_transport?: 'responses_background' | 'chat_completions' | null;
  provider_http_status?: number | null;
  provider_error_type?: string | null;
  provider_error_code?: string | null;
  provider_error_param?: string | null;
  elapsed_ms?: number | null;
  diagnostic_stage?:
    | 'submitting'
    | 'queued'
    | 'polling'
    | 'completed'
    | 'failed'
    | 'timed_out'
    | 'cancelled'
    | 'fallback'
    | null;
  diagnosticTrace?: AiJobDiagnosticTraceEvent[];
}

/** Campos adicionales que devuelve la cola global; no forman parte del GET de detalle. */
export interface ReceiptQueueJob extends ReceiptJob {
  attempts: number;
  max_attempts: number;
  created_at: string;
  receipt_id: string | null;
  store: string | null;
  file_name: string | null;
  receipt_status: ReceiptStatus | null;
  items: number;
}

export interface ReceiptQueueSnapshot {
  jobs: ReceiptQueueJob[];
  counts: { queued: number; running: number; failed: number };
}

export interface ReceiptConfirmResult {
  pricesRecorded: number;
  pantryMoved: number;
  pantryMerged: number;
  store: string | null;
}

/** Estados en los que la revision puede tocar lineas y confirmar. */
export function revisable(status: ReceiptStatus): boolean {
  return status === 'review' || status === 'failed' || status === 'stopped';
}

/** La suma de las lineas, en centimos: para ensenar si cuadra con el total del ticket. */
export function sumaDeLineas(lines: ReceiptItem[]): number {
  return lines.reduce((suma, linea) => suma + (linea.priceMinor ?? 0), 0);
}
