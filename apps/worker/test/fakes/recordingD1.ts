import { env } from 'cloudflare:test';

/**
 * The test D1 that remembers every SQL statement prepared through it. D1 bills rows read, so a read path that
 * must stay cheap is checked by the tables its statements name.
 */
export function recordingD1(): { d1: D1Database; statements: string[]; reset(): void } {
  const statements: string[] = [];
  const d1 = new Proxy(env.DB, {
    get(target, prop) {
      if (prop === 'prepare') return (query: string) => { statements.push(query); return target.prepare(query); };
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  return { d1, statements, reset: () => { statements.length = 0; } };
}

/** Statements that name the table, as a whole word in any quoting. */
export const touching = (statements: string[], table: string) =>
  statements.filter(s => new RegExp(`(^|[^a-z_])${table}([^a-z_]|$)`, 'i').test(s));
