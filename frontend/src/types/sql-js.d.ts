declare module 'sql.js' {
  interface Database {
    run(sql: string, params?: unknown[]): void;
    prepare(sql: string): Statement;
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
  export default function initSqlJs(config?: { locateFile?: (file: string) => string }): Promise<{ Database: new (data?: ArrayLike<number>) => Database }>;
  export { Database };
}