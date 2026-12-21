/** Test-only adapter for the synchronous bun:sqlite methods used by our stores. */
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";

// node:sqlite binds JS numbers as REAL, which changes RouterOS bucket division.
function bind(value: SQLInputValue) {
  return typeof value === "number" && Number.isSafeInteger(value) ? BigInt(value) : value;
}

export const constants = {
  SQLITE_OPEN_READONLY: 1,
  SQLITE_OPEN_READWRITE: 2,
  SQLITE_OPEN_CREATE: 4,
  SQLITE_OPEN_URI: 64,
};

export class Database {
  private readonly db: DatabaseSync;

  constructor(path: string, options: number | { readonly?: boolean } = {}) {
    const readOnly =
      typeof options === "number"
        ? Boolean(options & constants.SQLITE_OPEN_READONLY)
        : options.readonly;
    this.db = new DatabaseSync(path, {
      readOnly: readOnly ?? false,
      enableForeignKeyConstraints: false,
    });
  }

  get inTransaction() {
    return this.db.isTransaction;
  }

  close() {
    this.db.close();
  }

  serialize() {
    return this.db.serialize();
  }

  query(sql: string) {
    const statement = this.db.prepare(sql);
    return {
      get: (...args: SQLInputValue[]) => statement.get(...args.map(bind)) ?? null,
      run: (...args: SQLInputValue[]) => statement.run(...args.map(bind)),
      all: (...args: SQLInputValue[]) => statement.all(...args.map(bind)),
      values: (...args: SQLInputValue[]) => statement.all(...args.map(bind)).map(Object.values),
      iterate: (...args: SQLInputValue[]) => statement.iterate(...args.map(bind)),
    };
  }

  prepare(sql: string) {
    return this.query(sql);
  }

  run(sql: string, bindings?: SQLInputValue[]) {
    if (bindings) return this.query(sql).run(...bindings);
    this.db.exec(sql);
    return this.db
      .prepare("SELECT changes() AS changes, last_insert_rowid() AS lastInsertRowid")
      .get();
  }

  transaction<T extends unknown[], R>(callback: (...args: T) => R) {
    const wrap =
      (begin: string) =>
      (...args: T) => {
        const nested = this.inTransaction;
        this.db.exec(nested ? "SAVEPOINT nested_test" : begin);
        try {
          const result = callback(...args);
          this.db.exec(nested ? "RELEASE nested_test" : "COMMIT");
          return result;
        } catch (error) {
          this.db.exec(nested ? "ROLLBACK TO nested_test; RELEASE nested_test" : "ROLLBACK");
          throw error;
        }
      };
    return Object.assign(wrap("BEGIN"), { immediate: wrap("BEGIN IMMEDIATE") });
  }
}
