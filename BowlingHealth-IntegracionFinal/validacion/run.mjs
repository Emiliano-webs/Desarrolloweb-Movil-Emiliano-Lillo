// Ejecuta las pruebas automatizadas contra el API Gateway y escribe el paquete de evidencias en evidencia/<RUN>/.
//
//   node validacion/run.mjs --run RUN01                 pruebas que solo necesitan el gateway
//   node validacion/run.mjs --run RUN01 --docker        además: detiene servicios (P03, P11, P21), lee logs por cid y consulta SQL
//   node validacion/run.mjs --run RUN01 --only P04,P06  solo algunas pruebas
//
// Variables de entorno (se leen, nunca se escriben a disco): ADMIN_PASSWORD, PAYMENT_WEBHOOK_SECRET, GATEWAY_URL, VERSION, EJECUTOR.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CFG, PrepError, T, escribirReporte, logsPorCid, metaEjecucion } from "./lib.mjs";
import { AUTOMATIZADAS, ORDEN, crearCliente, login } from "./pruebas.mjs";

const aqui = dirname(fileURLToPath(import.meta.url));
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const pad = (n) => String(n).padStart(2, "0"), d = new Date();
const runId = arg("--run") ?? `RUN-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
const solo = arg("--only")?.split(",").map((s) => s.trim().toUpperCase());
const dirSalida = join(process.cwd(), "evidencia", runId);

const planPath = join(aqui, "..", "plan", "plan.json");
const plan = existsSync(planPath) ? JSON.parse(readFileSync(planPath, "utf8")) : { pruebas: [] };
const defDe = (id) => plan.pruebas.find((p) => p.id === id) ?? { id, nombre: id, flujo: "?", req: "?", ca: "?", tipo: "?" };
const CON_LOGS = new Set(["P04", "P06", "P08", "P09", "P10", "P12", "P13", "P15", "P18", "P19"]);

const meta = metaEjecucion(runId, CFG.docker ? "con --docker (servicios, logs y SQL)" : "solo gateway");
console.log(`\n${runId} · ${meta.fecha} · gateway ${CFG.gw}\n`);

// ---------- preparación (datos ficticios; queda como evidencia auxiliar) ----------
const setup = new T({ id: "SETUP" }, runId);
const ctx = { A: null, B: null, adminToken: null, creados: [], estado: {} };
try {
  ctx.A = await crearCliente(setup, "A"); ctx.B = await crearCliente(setup, "B");
  setup.nota("Clientes ficticios A y B creados con RUN generado y correo @example.com. Las contraseñas no se guardan en la evidencia.");
} catch (e) {
  console.error("No se pudo preparar el entorno de prueba:", e.message, "\nRevisa que el sistema esté levantado (docker compose ps) y que DEV_EXPOSE_TOKENS=true.");
  escribirReporte(dirSalida, meta, [], [{ nombre: "SETUP", t: setup }]);
  process.exit(2);
}

// ---------- ejecución ----------
const resultados = [];
for (const id of ORDEN) {
  if (solo && !solo.includes(id)) continue;
  const t = new T(defDe(id), runId);
  process.stdout.write(`${id} ${t.def.nombre.slice(0, 60).padEnd(60)} `);
  try { await AUTOMATIZADAS[id](t, ctx); }
  catch (e) {
    if (e instanceof PrepError) { t.estado = "BLOQUEADA"; t.motivo ??= e.message; }
    else { t.estado = "FALLIDA"; t.checks.push({ descripcion: "Excepción inesperada en la prueba", esperado: "sin excepciones", observado: String(e.message).slice(0, 200), ok: false }); }
  }
  if (CFG.docker && CON_LOGS.has(id)) {
    const cids = [...new Set(t.calls.filter((c) => !/^(preparación|verificación)/.test(c.etiqueta ?? "")).map((c) => c.cid))].slice(0, 3);
    t.logs = cids.map(logsPorCid).join("\n");
  }
  console.log(t.estado + (t.motivo ? ` (${t.motivo.slice(0, 70)})` : ""));
  resultados.push({ t });
}

// ---------- limpieza: anula los pedidos creados para devolver el stock apartado ----------
const limpieza = new T({ id: "LIMPIEZA" }, runId);
if (CFG.cleanup) {
  for (const { id, c } of ctx.creados) {
    try { await login(limpieza, c); } catch { /* si falla el login se intenta con el token anterior */ }
    await limpieza.call("POST", `/orders/${id}/cancellation`, { token: c.token, body: { reason: "limpieza de la validación automática" }, etiqueta: `anular ${id}` });
  }
  limpieza.nota(`Se intentó anular ${ctx.creados.length} pedidos creados por la suite. El historial conserva los registros CANCELLED (no se borran). Para restaurar por completo: docker compose down -v.`);
} else limpieza.nota("Limpieza omitida (--no-cleanup).");

const r = escribirReporte(dirSalida, meta, resultados, [{ nombre: "SETUP", t: setup }, { nombre: "LIMPIEZA", t: limpieza }]);
console.log(`\nResumen: ${r.aprobadas} aprobadas · ${r.fallidas} fallidas · ${r.bloqueadas} bloqueadas (de ${r.total})`);
console.log(`Evidencias en: ${dirSalida}\n  ${runId}_ficha.md  ${runId}_resultado.json  ${runId}_indice.csv`);
process.exit(r.fallidas ? 1 : 0);
