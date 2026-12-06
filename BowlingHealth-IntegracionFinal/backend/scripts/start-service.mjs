// Lanzador de un servicio dentro de su contenedor.
//   node scripts/start-service.mjs <clients|inventory|orders|payments|graphql>
// 1) Lee los secretos del servicio desde HashiCorp Vault (token propio con política de solo lectura).
// 2) Los entrega al proceso del servicio como variables de entorno (solo en memoria; nunca se escriben a disco).
// 3) Arranca el servicio. Si VAULT_ADDR no está definido, usa el entorno tal cual (modo local sin Vault).
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const ENTRY = {
  clients: "services/clients/src/index.ts",
  inventory: "services/inventory/src/index.ts",
  orders: "services/orders/src/index.ts",
  payments: "services/payments/src/index.ts",
  graphql: "services/graphql/src/index.ts",
};
const service = process.argv[2];
if (!ENTRY[service]) {
  console.error("Uso: node scripts/start-service.mjs <" + Object.keys(ENTRY).join("|") + ">");
  process.exit(1);
}

const log = (o) => console.log(JSON.stringify({ ts: new Date().toISOString(), svc: service, ...o }));
const childEnv = { ...process.env, SERVICE_NAME: service };

async function readVault(addr, token, path) {
  let lastError = "";
  for (let i = 1; i <= 40; i++) {
    try {
      const r = await fetch(`${addr}/v1/secret/data/${path}`, { headers: { "X-Vault-Token": token }, signal: AbortSignal.timeout(3000) });
      if (r.ok) return (await r.json()).data.data;
      lastError = "HTTP " + r.status;
      if (r.status === 403 || r.status === 404) break; // no tiene sentido reintentar: política o ruta incorrecta
    } catch (e) {
      lastError = String(e.cause?.code ?? e.message);
    }
    await new Promise((res) => setTimeout(res, 1500));
  }
  throw new Error(`No se pudo leer secret/${path} de Vault (${lastError})`);
}

if (process.env.VAULT_ADDR) {
  try {
    const token = (process.env.VAULT_TOKEN ?? readFileSync(process.env.VAULT_TOKEN_FILE, "utf8")).trim();
    for (const path of (process.env.VAULT_PATHS ?? "common").split(",").map((p) => p.trim()).filter(Boolean)) {
      const data = await readVault(process.env.VAULT_ADDR, token, path);
      Object.assign(childEnv, data);
      // Solo se registran los NOMBRES de los secretos, nunca sus valores
      log({ evt: "vault_load", path: "secret/" + path, status: "OK", secrets: Object.keys(data) });
    }
    childEnv.SECRETS_SOURCE = "vault";
  } catch (e) {
    log({ evt: "vault_load", status: "ERROR", message: e.message });
    process.exit(1);
  }
} else {
  log({ evt: "vault_load", status: "SKIPPED", message: "VAULT_ADDR no definido: se usan variables de entorno / .env" });
}

const require = createRequire(import.meta.url);
const tsx = require.resolve("tsx/cli");
const child = spawn(process.execPath, [tsx, ENTRY[service]], { stdio: "inherit", env: childEnv });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 1));
