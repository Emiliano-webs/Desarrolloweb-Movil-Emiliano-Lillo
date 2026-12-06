// Utilidades de la suite de validación: llamadas HTTP con registro de evidencia, checks y ficha de ejecución.
// No guarda contraseñas, tokens ni firmas: se enmascaran antes de escribir cualquier archivo.
import { createHmac, createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";

export const CFG = {
  gw: process.env.GATEWAY_URL ?? "http://localhost:8080/api",
  adminEmail: process.env.ADMIN_EMAIL ?? "admin@bowlinghealth.cl",
  adminPassword: process.env.ADMIN_PASSWORD,               // solo en memoria; no se escribe en evidencias
  webhookSecret: process.env.PAYMENT_WEBHOOK_SECRET,       // idem
  deliveryFee: Number(process.env.DELIVERY_FEE ?? 1500),
  docker: process.argv.includes("--docker"),               // permite detener servicios, leer logs y consultar SQL
  cleanup: !process.argv.includes("--no-cleanup"),
};

// ---------- enmascaramiento ----------
const SECRETOS = /^(password|accessToken|refreshToken|token|devToken|authorization|x-signature|clave)$/i;
export function mask(v) {
  if (Array.isArray(v)) return v.map(mask);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRETOS.test(k) ? "***" : mask(x)]));
  if (typeof v === "string") return v.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "***JWT***").replace(/Bearer\s+\S+/gi, "Bearer ***");
  return v;
}

// ---------- tiempo ----------
export const ahoraLocal = () => {
  const d = new Date(), p = (n) => String(n).padStart(2, "0"), off = -d.getTimezoneOffset();
  const s = off >= 0 ? "+" : "-";
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${s}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`;
};
export const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- docker (opcional) ----------
export function docker(args, { permitirFallo = false } = {}) {
  try { return execFileSync("docker", ["compose", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { if (permitirFallo) return ""; throw new Error(`docker compose ${args.join(" ")}: ${String(e.message).split("\n")[0]}`); }
}
export function sqlOrders(consulta) {
  const u = process.env.ORDERS_DB_USER ?? "orders_user", d = process.env.ORDERS_DB_NAME ?? "orders_db";
  return docker(["exec", "-T", "db-orders", "psql", "-U", u, "-d", d, "-At", "-F", " | ", "-c", consulta]).trim();
}
export async function esperarSaludable(servicio, maxS = 120) {
  for (let i = 0; i < maxS / 3; i++) {
    if (/\(healthy\)/.test(docker(["ps", servicio], { permitirFallo: true }))) return true;
    await esperar(3000);
  }
  return false;
}
const SERVICIOS_LOG = ["api-gateway", "auth-service", "orders", "clients", "inventory", "payments", "graphql"];
export function logsPorCid(cid) {
  let out = `LOGS DE LA OPERACIÓN cid=${cid}\n`;
  for (const s of [...SERVICIOS_LOG, "db-orders", "db-inventory", "db-payments"]) {
    const clave = s.startsWith("db-") ? `cid=${cid}` : cid;
    const lineas = docker(["logs", "--no-color", "-t", s], { permitirFallo: true }).split("\n").filter((l) => l.includes(clave));
    out += `\n=== ${s} ===\n${lineas.length ? mask(lineas.join("\n")) : "(sin líneas para este cid)"}\n`;
  }
  return out;
}

// ---------- RUN chileno válido (datos ficticios) ----------
const dv = (b) => { let s = 0, m = 2; for (let i = b.length - 1; i >= 0; i--) { s += Number(b[i]) * m; m = m === 7 ? 2 : m + 1; } const r = 11 - (s % 11); return r === 11 ? "0" : r === 10 ? "K" : String(r); };
export const runFicticio = () => { const b = String(10000000 + Math.floor(Math.random() * 8000000)); return b + "-" + dv(b); };
export const runConDvErroneo = () => { const r = runFicticio(); const d = r.slice(-1); return r.slice(0, -1) + (d === "1" ? "2" : "1"); };

// ---------- JWT manipulados (solo para pruebas de rechazo) ----------
const b64u = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
export const jwtAlgNone = () => `${b64u({ alg: "none", typ: "JWT" })}.${b64u({ sub: "x", role: "ADMIN", exp: Math.floor(Date.now() / 1000) + 600 })}.`;
export function jwtRolAlterado(token) {
  const [h, p, s] = token.split(".");
  const c = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
  return `${h}.${b64u({ ...c, role: "ADMIN" })}.${s}`;            // se conserva la firma original: debe ser rechazado
}
export const firmarWebhook = (secreto, cuerpoCrudo, ts = Math.floor(Date.now() / 1000)) =>
  ({ "x-timestamp": String(ts), "x-signature": "sha256=" + createHmac("sha256", secreto).update(`${ts}.`).update(cuerpoCrudo).digest("hex") });

export function puertoAbierto(host, port, ms = 1500) {
  return new Promise((res) => {
    const s = net.connect({ host, port });
    const fin = (v) => { s.destroy(); res(v); };
    s.setTimeout(ms, () => fin(false)); s.on("connect", () => fin(true)); s.on("error", () => fin(false));
  });
}

// ---------- prueba: llamadas, checks y estado ----------
export class PrepError extends Error {}

export class T {
  constructor(def, runId) {
    Object.assign(this, { def, runId, calls: [], checks: [], notas: [], extras: {}, estado: "APROBADA", motivo: null, inicio: ahoraLocal(), cids: [] });
  }
  async call(method, path, { body, token, cid, headers = {}, crudo, etiqueta } = {}) {
    cid ??= `${this.def.id.toLowerCase()}-${randomUUID().slice(0, 12)}`;
    const h = { "x-correlation-id": cid, ...headers };
    if (token) h.authorization = "Bearer " + token;
    let cuerpo;
    if (crudo !== undefined) cuerpo = crudo; else if (body !== undefined) { h["content-type"] = "application/json"; cuerpo = JSON.stringify(body); }
    const t0 = Date.now();
    const reg = { n: this.calls.length + 1, etiqueta: etiqueta ?? null, cid, metodo: method, ruta: path, tsInicio: new Date(t0).toISOString(), req: { headers: mask(h), body: body !== undefined ? mask(body) : crudo !== undefined ? mask(JSON.parse(crudo)) : undefined } };
    let status = 0, data = null, rh = {};
    try {
      const r = await fetch(CFG.gw + path, { method, headers: h, body: cuerpo, signal: AbortSignal.timeout(25000) });
      status = r.status; rh = { "x-correlation-id": r.headers.get("x-correlation-id") };
      const txt = await r.text(); try { data = txt ? JSON.parse(txt) : null; } catch { data = { _noJson: txt.slice(0, 200) }; }
    } catch (e) { data = { _errorDeRed: String(e.cause?.code ?? e.name) }; }
    Object.assign(reg, { status, ms: Date.now() - t0, resp: mask(data), respHeaders: rh });
    this.calls.push(reg); this.cids.push(cid);
    return { status, data, cid, headers: rh };
  }
  // check(descripcion, esperado, condicion, observado): deja separado lo esperado de lo observado
  check(descripcion, esperado, condicion, observado) {
    this.checks.push({ descripcion, esperado, observado: mask(observado), ok: Boolean(condicion) });
    if (!condicion && this.estado === "APROBADA") this.estado = "FALLIDA";
    return Boolean(condicion);
  }
  nota(t) { this.notas.push(t); }
  bloquear(motivo) { this.estado = "BLOQUEADA"; this.motivo = motivo; throw new PrepError(motivo); }
}

// ---------- reporte ----------
const sha = (s) => createHash("sha256").update(s).digest("hex");

export function escribirReporte(dir, meta, resultados, auxiliares = []) {
  mkdirSync(dir, { recursive: true });
  const indice = ["evidencia_id,prueba,archivo,sha256"];
  const fichas = [];
  for (const { t, setupFile } of resultados) {
    const id = `E-${meta.runId}-${t.def.id}`;
    const archivo = `${meta.runId}_${t.def.id}.json`;
    const json = JSON.stringify({ evidencia: id, prueba: t.def, estado: t.estado, motivo: t.motivo, inicio: t.inicio, checks: t.checks, notas: t.notas, extras: mask(t.extras), llamadas: t.calls }, null, 2);
    writeFileSync(`${dir}/${archivo}`, json);
    indice.push(`${id},${t.def.id},${archivo},${sha(json)}`);
    if (t.logs) { const a = `${meta.runId}_${t.def.id}_logs.txt`; writeFileSync(`${dir}/${a}`, t.logs); indice.push(`${id}-LOGS,${t.def.id},${a},${sha(t.logs)}`); }
    const f = [];
    f.push(`### ${t.def.id} · ${t.def.nombre}`);
    f.push(`- **Contexto:** ${meta.runId} · flujo ${t.def.flujo} · requisito ${t.def.req} · criterio ${t.def.ca} · tipo ${t.def.tipo} · inicio ${t.inicio}`);
    f.push(`- **Estado final:** **${t.estado}**${t.motivo ? ` — ${t.motivo}` : ""}`);
    f.push(`- **Fuentes:** \`${archivo}\`${t.logs ? `, \`${meta.runId}_${t.def.id}_logs.txt\`` : ""}`);
    f.push(`- **Vinculación (x-correlation-id):** ${[...new Set(t.cids)].slice(0, 12).map((c) => "`" + c + "`").join(", ") || "—"}`);
    if (t.notas.length) f.push(`- **Notas / restricciones de interpretación:** ${t.notas.join(" · ")}`);
    f.push("", "| # | Comprobación | Esperado | Observado | Resultado |", "|---|---|---|---|---|");
    t.checks.forEach((c, i) => f.push(`| ${i + 1} | ${c.descripcion} | ${c.esperado} | ${String(JSON.stringify(c.observado) ?? "").replace(/\|/g, "/").slice(0, 160)} | ${c.ok ? "OK" : "**FALLA**"} |`));
    fichas.push(f.join("\n"));
  }
  for (const { nombre, t } of auxiliares) {
    const archivo = `${meta.runId}_${nombre}.json`;
    const json = JSON.stringify({ auxiliar: nombre, inicio: t.inicio, notas: t.notas, extras: mask(t.extras), llamadas: t.calls }, null, 2);
    writeFileSync(`${dir}/${archivo}`, json);
    indice.push(`E-${meta.runId}-${nombre},${nombre},${archivo},${sha(json)}`);
  }
  const cuenta = (e) => resultados.filter((r) => r.t.estado === e).length;
  const resumen = { aprobadas: cuenta("APROBADA"), fallidas: cuenta("FALLIDA"), bloqueadas: cuenta("BLOQUEADA"), total: resultados.length };
  const res = { meta, resumen, pruebas: resultados.map(({ t }) => ({ id: t.def.id, nombre: t.def.nombre, estado: t.estado, motivo: t.motivo, checksFallidos: t.checks.filter((c) => !c.ok).map((c) => c.descripcion) })) };
  writeFileSync(`${dir}/${meta.runId}_resultado.json`, JSON.stringify(res, null, 2));
  const md = [
    `# Ficha de ejecución ${meta.runId}`, "",
    "| Campo | Valor |", "|---|---|",
    `| Fecha y hora | ${meta.fecha} |`, `| Ejecutor | ${meta.ejecutor} |`, `| Versión / commit | ${meta.version} |`,
    `| Entorno | ${meta.entorno} |`, `| Gateway | ${meta.gateway} |`, `| Navegador / viewport | ${meta.navegador} |`,
    `| Modo | ${meta.modo} |`, "",
    `**Resumen:** ${resumen.aprobadas} aprobadas · ${resumen.fallidas} fallidas · ${resumen.bloqueadas} bloqueadas (de ${resumen.total} ejecutadas por el script).`, "",
    "Las pruebas manuales (interfaz, responsivo, sesión expirada) NO están en esta ficha: se registran aparte.", "",
    ...fichas.flatMap((f) => [f, ""]),
  ].join("\n");
  writeFileSync(`${dir}/${meta.runId}_ficha.md`, md);
  writeFileSync(`${dir}/${meta.runId}_indice.csv`, indice.join("\n") + "\n");
  return resumen;
}

export function metaEjecucion(runId, modo) {
  let version = process.env.VERSION ?? "";
  if (!version) { try { version = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { version = "SIN-COMMIT (declara la versión con VERSION=...)"; } }
  return { runId, fecha: ahoraLocal(), ejecutor: process.env.EJECUTOR ?? os.userInfo().username, version, entorno: `Node ${process.version} · ${os.platform()} ${os.release()} · local`, gateway: CFG.gw, navegador: "N/A (API directa vía gateway; la parte de interfaz se registra en el protocolo manual)", modo };
}
