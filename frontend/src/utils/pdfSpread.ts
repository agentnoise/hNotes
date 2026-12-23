/** The PDF pages on screen: `page` alone, or the pair it is in when two face
 *  each other (1 and 2, 3 and 4, …). */
export function pagesShown(page: number, total: number, facing: boolean): number[] {
  if (!facing) return [page];
  const left = page % 2 === 0 ? page - 1 : page;
  return left < total ? [left, left + 1] : [left];
}
