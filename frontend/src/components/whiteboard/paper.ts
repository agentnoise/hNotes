/** What a written note can be written on. */
export const PAPERS = ['lines', 'dots', 'plain'] as const;
export type Paper = (typeof PAPERS)[number];
