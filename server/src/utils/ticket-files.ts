/**
 * Leer el fichero de un ticket del disco (HOGARIA-SPEC ## 12aj): el mismo recorrido validado
 * que el avatar (`utils/uploads.ts`), sin parsear nada —los bytes que se le pasan al modelo son
 * los que hay en el disco, ni un byte mas.
 */
import { readUpload } from './uploads.js';

export interface TicketFile {
  url: string;
  kind: 'png' | 'jpeg' | 'webp' | 'pdf';
}

/** Todas las fotos de un ticket, en el orden en que se hicieron. */
export function ficherosDeTicket(recibo: Record<string, unknown>): TicketFile[] {
  return [
    { url: String(recibo.file_url), kind: recibo.file_kind as TicketFile['kind'] },
    ...(JSON.parse(String(recibo.extra_files ?? '[]')) as TicketFile[])
  ];
}

export function leerTicket(url: string): Buffer | null {
  const leido = readUpload(url);
  return leido?.body ?? null;
}
