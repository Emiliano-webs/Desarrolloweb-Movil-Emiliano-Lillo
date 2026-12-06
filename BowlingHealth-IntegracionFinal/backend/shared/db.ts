import "./env";
import { Pool, type PoolClient } from "pg";
import { env } from "./env";
import { currentCid } from "./context";

type Prefix = "CLIENTS" | "INVENTORY" | "ORDERS" | "PAYMENTS";
const SERVICE_OF = new WeakMap<object, string>();

// Resume una sentencia SQL en (operación, tabla). Nunca se registran los parámetros ni los valores.
export function describeSql(sql: string): { op: string; table: string } {
  const s = sql.replace(/\/\*[\s\S]*?\*\//g, "").trim().replace(/\s+/g, " ");
  const op = (s.split(" ", 1)[0] ?? "").toUpperCase();
  const m =
    op === "INSERT" ? /^INSERT INTO\s+"?(\w+)/i.exec(s)
    : op === "UPDATE" ? /^UPDATE\s+"?(\w+)/i.exec(s)
    : op === "DELETE" ? /^DELETE FROM\s+"?(\w+)/i.exec(s)
    : /\bFROM\s+"?(\w+)/i.exec(s);
  return { op, table: m?.[1] ?? "-" };
}

// Registra cada consulta hecha dentro de una petición HTTP (con su cid) y le agrega el cid como
// comentario SQL: así el log del contenedor PostgreSQL muestra la misma referencia de correlación.
// Solo actúa cuando hay una petición en curso; el arranque (esquema, semillas) no se registra.
export function traced(svc: string, args: any[], run: (a: any[]) => any): any {
  const cid = currentCid();
  const first = args[0];
  const text: string | undefined = typeof first === "string" ? first : first?.text;
  if (!cid || typeof text !== "string" || typeof args[args.length - 1] === "function" || first?.name) return run(args);
  if (/^\s*SELECT 1\s*;?\s*$/i.test(text)) return run(args);

  const tagged = `/* cid=${cid} */ ${text}`;
  const newArgs = typeof first === "string" ? [tagged, ...args.slice(1)] : [{ ...first, text: tagged }, ...args.slice(1)];
  const { op, table } = describeSql(text);
  const t0 = Date.now();
  const log = (status: "OK" | "ERROR", rows?: number) =>
    console.log(JSON.stringify({ ts: new Date().toISOString(), svc, cid, evt: "db", op, table, status, rows, ms: Date.now() - t0 }));

  const out = run(newArgs);
  if (out && typeof out.then === "function") {
    return out.then(
      (r: any) => {
        log("OK", typeof r?.rowCount === "number" ? r.rowCount : undefined);
        return r;
      },
      (e: unknown) => {
        log("ERROR");
        throw e;
      }
    );
  }
  return out;
}

export function createPool(prefix: Prefix): Pool {
  const svc = prefix.toLowerCase();
  const pool = new Pool({
    host: process.env[`${prefix}_DB_HOST`] ?? "localhost",
    port: Number(env(`${prefix}_DB_PORT`)),
    user: env(`${prefix}_DB_USER`),
    password: env(`${prefix}_DB_PASSWORD`),
    database: env(`${prefix}_DB_NAME`),
    application_name: svc, // aparece en el log de PostgreSQL (%a)
    max: 10,
  });
  SERVICE_OF.set(pool, svc);
  const original = pool.query.bind(pool) as any;
  (pool as any).query = (...args: any[]) => traced(svc, args, (a) => original(...a));
  return pool;
}

export async function waitForDb(pool: Pool, tries = 30): Promise<void> {
  for (let i = 1; i <= tries; i++) {
    try {
      await pool.query("SELECT 1");
      return;
    } catch (e: any) {
      if (i === tries) throw e;
      console.log(`Esperando la base de datos (${i}/${tries})...`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

export async function tx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const svc = SERVICE_OF.get(pool) ?? "db";
  const raw = await pool.connect();
  const rawQuery = raw.query.bind(raw) as any;
  // Cliente "envuelto": mismas funciones, pero cada query() queda registrada
  const c = new Proxy(raw, {
    get(target, prop) {
      if (prop === "query") return (...a: any[]) => traced(svc, a, (x) => rawQuery(...x));
      const v = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as PoolClient;
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    raw.release();
  }
}
