// The part of Node's built-in node:sqlite (Node 22.13+) the tests use; the app has no Node types.
declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string);
    exec(sql: string): void;
    prepare(sql: string): {
      run(...params: (string | number | null)[]): unknown;
      all(...params: (string | number | null)[]): unknown[];
      get(...params: (string | number | null)[]): unknown;
    };
    close(): void;
  }
}
