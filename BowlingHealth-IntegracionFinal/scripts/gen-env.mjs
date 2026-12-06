// Genera .env (en la raíz del proyecto) con secretos aleatorios.
// Uso:  node scripts/gen-env.mjs         |  node scripts/gen-env.mjs --force   (reemplaza el actual)
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

if (existsSync(".env") && !process.argv.includes("--force")) {
  console.log(".env ya existe. Usa --force para reemplazarlo (si ya había contenedores, ejecuta antes: docker compose down -v).");
  process.exit(0);
}
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const b64 = (s) => Buffer.from(s).toString("base64");
const rnd = (n = 24) => randomBytes(n).toString("hex");
const adminPassword = "Admin-" + rnd(6) + "!";

let env = readFileSync(".env.example", "utf8");
const set = (key, value) => { env = env.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=${value}`); };

set("VAULT_ROOT_TOKEN", "root-" + rnd(16));
for (const k of ["CLIENTS", "INVENTORY", "ORDERS", "PAYMENTS"]) set(`${k}_DB_PASSWORD`, rnd());
set("JWT_PRIVATE_KEY_B64", b64(privateKey));
set("JWT_PUBLIC_KEY_B64", b64(publicKey));
set("RUN_AES_KEY_B64", randomBytes(32).toString("base64"));
set("RUN_BLINDINDEX_KEY_B64", randomBytes(32).toString("base64"));
set("SERVICE_TOKEN", rnd(32));
set("PAYMENT_WEBHOOK_SECRET", rnd(32));
set("ADMIN_PASSWORD", adminPassword);

writeFileSync(".env", env);
console.log(".env creado.");
console.log("Admin inicial:  admin@bowlinghealth.cl  /  " + adminPassword);
