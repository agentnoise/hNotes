// §55 Phase 2 — read/write the per-PDF annotation sidecar.

import { request } from './http';
import type { PdfAnnotation, PdfAnnotationsDoc } from '@app-types/index';

function qs(pdf: string, root?: string): string {
  const params = new URLSearchParams({ pdf });
  if (root) params.set('root', root);
  return params.toString();
}

/** Load a PDF's annotations. Returns an empty doc when none exist yet. */
export async function getPdfAnnotations(pdf: string, root?: string): Promise<PdfAnnotationsDoc> {
  return request<PdfAnnotationsDoc>(`/pdf-annotations?${qs(pdf, root)}`);
}

/** Replace a PDF's annotations (whole-document write). */
export async function savePdfAnnotations(
  pdf: string,
  annotations: PdfAnnotation[],
  root?: string,
): Promise<void> {
  await request<void>(`/pdf-annotations?${qs(pdf, root)}`, {
    method: 'PUT',
    body: JSON.stringify({ annotations }),
  });
}
