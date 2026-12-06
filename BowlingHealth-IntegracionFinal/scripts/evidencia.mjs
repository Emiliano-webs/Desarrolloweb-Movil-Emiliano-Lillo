// Junta en un solo archivo las líneas de log de cada contenedor que corresponden a UNA operación (cid).
// Uso:  node scripts/evidencia.mjs <cid>      -> evidencia/<cid>.txt
// Los logs de la aplicación no contienen secretos ni tokens (se registran nombres de secretos, nunca valores).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const cid = process.argv[2];
if (!cid) { console.error("Uso: node scripts/evidencia.mjs <cid>"); process.exit(1); }

const logs = (svc) => {
  try { return execFileSync("docker", ["compose", "logs", "--no-color", "-t", svc], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n"); }
  catch (e) { return [`(no se pudo leer el log de ${svc}: ${e.message.split("\n")[0]})`]; }
};
const sections = [
  ["2) API GATEWAY  (pidió validación y enrutó)", "api-gateway", (l) => l.includes(cid)],
  ["3) AUTH SERVICE  (autenticó/autorizó ANTES de enrutar; leyó la clave en Vault)", "auth-service", (l) => l.includes(cid)],
  ["SECRET MANAGER  (auditoría de lecturas de secretos, últimas 12)", "vault", (l) => l.includes('"path":"secret/data/') && l.includes('"type":"request"')],
  ["4) BACKEND: orders  (verificación de secretos + operación)", "orders", (l) => l.includes(cid)],
  ["4) BACKEND: clients  (llamada interna: valida SERVICE_TOKEN)", "clients", (l) => l.includes(cid)],
  ["4) BACKEND: inventory  (llamada interna: valida SERVICE_TOKEN)", "inventory", (l) => l.includes(cid)],
  ["5) PERSISTENCIA: db-orders  (log de PostgreSQL con el mismo cid)", "db-orders", (l) => l.includes(`cid=${cid}`)],
];
let out = `EVIDENCIA DE LA OPERACIÓN  cid=${cid}\nGenerado: ${new Date().toString()}\n`;
for (const [title, svc, keep] of sections) {
  let lines = logs(svc).filter(keep);
  if (svc === "vault") lines = lines.slice(-12);
  out += `\n${"=".repeat(78)}\n${title}\n${"=".repeat(78)}\n${lines.length ? lines.join("\n") : "(sin líneas para este cid)"}\n`;
}
mkdirSync("evidencia", { recursive: true });
writeFileSync(`evidencia/${cid}.txt`, out);
console.log(out);
console.log(`\nGuardado en evidencia/${cid}.txt`);
