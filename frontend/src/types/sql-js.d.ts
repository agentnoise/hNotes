declare module 'sql.js' {
  interface Database {
    run(sql: string, params?: unknown[]): void;
    prepare(sql: string): Statement;
    /** Execute a SQL string and return an array of result sets — one per
     *  statement. Each set has `columns` and a 2D `values` array. */
    exec(sql: string, params?: unknown[]): Array<{
      columns: string[];
      values: Array<Array<unknown>>;
    }>;
    export(): Uint8Array;
    close(): void;
  }
  interface Statement {
    bind(params?: unknown[]): boolean;
    step(): boolean;
    reset(): boolean;
    free(): boolean;
    getAsObject(params?: unknown[]): Record<string, unknown>;
  }
  export default function initSqlJs(config?: {
    locateFile?: (file: string) => string;
    /** Pre-loaded wasm bytes — bypasses fetch (used in Node tests). */
    wasmBinary?: Uint8Array;
  }): Promise<{ Database: new (data?: ArrayLike<number>) => Database }>;
  export { Database };
}