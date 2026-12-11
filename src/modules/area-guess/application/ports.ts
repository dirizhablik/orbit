/**
 * Turns short texts (event titles, area names) into meaning vectors. Runs inside Orbit, so titles
 * never leave the server for sorting.
 */
export interface TextEmbedder {
  /**
   * One unit-length vector per text, in input order, all the same length; `[]` for no texts.
   * Rejects with `DomainError("unavailable")` when the model can't load.
   */
  embed(texts: readonly string[]): Promise<number[][]>;
}
