import http from "node:http";
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

// PRUEBA AUTOMATIZADA del API Gateway + Auth Service (sin Docker).
// Usa un Vault simulado y backends simulados; los tokens JWT RS256 son reales. Qué NO prueba: Vault real ni los backends reales.
// Requisitos: Node 20+, y haber ejecutado  npm install  dentro de auth-service/  (necesita jsonwebtoken).
// Uso (desde la raíz del proyecto):  node tests/gateway-auth.e2e.mjs
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(ROOT, "auth-service") + "/");
const jwt = require("jsonwebtoken");

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const sign = (role, opts = {}) => jwt.sign({ role }, privateKey, { algorithm: "RS256", issuer: "clients-service", subject: "user-1", jwtid: "j1", expiresIn: 900, ...opts });

const tokenFile = join(mkdtempSync(join(tmpdir(), "vt-")), "auth-service");
writeFileSync(tokenFile, "tok-auth-service\n");

// Vault simulado
let vaultUp = true; const vaultReads = [];
const vault = http.createServer((req, res) => {
  if (!vaultUp) { req.socket.destroy(); return; }
  vaultReads.push({ url: req.url, token: req.headers["x-vault-token"] });
  if (req.headers["x-vault-token"] !== "tok-auth-service") { res.writeHead(403); return res.end("{}"); }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ data: { data: { JWT_PUBLIC_KEY_B64: Buffer.from(publicKey).toString("base64") } } }));
});
// Backends simulados
const seen = { orders: [], inventory: [] };
const mk = (name) => http.createServer((req, res) => {
  let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
    seen[name].push({ method: req.method, url: req.url, cid: req.headers["x-correlation-id"], svcTok: req.headers["x-service-token"], body: b });
    res.writeHead(name === "orders" ? 201 : 200, { "content-type": "application/json" });
    res.end(JSON.stringify({ from: name, echo: b ? JSON.parse(b) : null }));
  });
});
const listen = (s, p) => new Promise((r) => s.listen(p, "127.0.0.1", r));
await listen(vault, 18200); const orders = mk("orders"), inventory = mk("inventory");
await listen(orders, 13003); await listen(inventory, 13002);

const logs = { auth: [], gw: [] };
const run = (file, env, bucket) => { const c = spawn(process.execPath, [file], { env: { ...process.env, ...env }, cwd: ROOT }); c.stdout.on("data", (d) => String(d).trim().split("\n").forEach((l) => bucket.push(JSON.parse(l)))); c.stderr.on("data", (d) => process.stderr.write(d)); return c; };
const auth = run("auth-service/server.mjs", { PORT: 14000, VAULT_ADDR: "http://127.0.0.1:18200", VAULT_TOKEN_FILE: tokenFile, VAULT_KEY_TTL_MS: 0 }, logs.auth);
const gw = run("api-gateway/server.mjs", { PORT: 18080, AUTH_URL: "http://127.0.0.1:14000", UPSTREAM_ORDERS: "http://127.0.0.1:13003", UPSTREAM_INVENTORY: "http://127.0.0.1:13002", UPSTREAM_CLIENTS: "http://127.0.0.1:13999", UPSTREAM_PAYMENTS: "http://127.0.0.1:13999", UPSTREAM_GRAPHQL: "http://127.0.0.1:13999" }, logs.gw);
await new Promise((r) => setTimeout(r, 800));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { (cond ? pass++ : fail++); console.log((cond ? "  OK   " : "  FALLA") + " " + name + (cond ? "" : "  " + extra)); };
const G = "http://127.0.0.1:18080";
const call = (path, o = {}) => fetch(G + path, { ...o, headers: { Origin: "http://localhost:5500", ...(o.headers ?? {}) } });
const mark = () => ({ o: seen.orders.length, i: seen.inventory.length, a: logs.auth.length, g: logs.gw.length });

console.log("1) Catálogo público");
let m = mark(); let r = await call("/api/products?size=50", { headers: { "x-correlation-id": "web-public-0001" } });
ok("200 desde inventory", r.status === 200 && (await r.json()).from === "inventory");
ok("no consultó al Auth Service", logs.auth.length === m.a && !logs.gw.slice(m.g).some((l) => l.evt === "auth_check"));
ok("CORS + cid expuesto", r.headers.get("access-control-allow-origin") === "http://localhost:5500" && r.headers.get("access-control-expose-headers") === "x-correlation-id" && r.headers.get("x-correlation-id") === "web-public-0001");

console.log("2) POST /orders SIN token");
m = mark(); r = await call("/api/orders", { method: "POST", headers: { "content-type": "application/json", "x-correlation-id": "web-notoken-001" }, body: JSON.stringify({ items: [] }) });
ok("401", r.status === 401, r.status);
ok("NO se enruta a orders", seen.orders.length === m.o);
ok("gateway registró blocked/routed:false", logs.gw.slice(m.g).some((l) => l.evt === "blocked" && l.routed === false && l.cid === "web-notoken-001"));
ok("auth-service registró DENY missing_token", logs.auth.slice(m.a).some((l) => l.verdict === "DENY" && l.reason === "missing_token"));

console.log("3) POST /orders CLIENTE válido (éxito)");
m = mark(); const body = { addressId: "a", items: [{ productId: 1, quantity: 2 }] };
r = await call("/api/orders", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + sign("CLIENTE"), "x-correlation-id": "web-success-001", "x-service-token": "INTENTO" }, body: JSON.stringify(body) });
const j = await r.json();
ok("201 con el cuerpo reenviado intacto", r.status === 201 && j.from === "orders" && j.echo.items[0].quantity === 2, JSON.stringify(j));
const sOrd = seen.orders.slice(m.o)[0];
ok("orders recibió el mismo cid", sOrd?.cid === "web-success-001");
ok("x-service-token del cliente fue eliminado", sOrd && sOrd.svcTok === undefined);
await sleep(150); // el log "response" se escribe al terminar de enviar el cuerpo
const gl = logs.gw.slice(m.g).filter((l) => l.cid === "web-success-001").map((l) => l.evt);
ok("gateway: request → auth_check → route → response", JSON.stringify(gl) === JSON.stringify(["request", "auth_check", "route", "response"]), JSON.stringify(gl));
const aV = logs.auth.slice(m.a).filter((l) => l.cid === "web-success-001").map((l) => l.evt);
ok("auth-service: vault_read → validate", JSON.stringify(aV) === JSON.stringify(["vault_read", "validate"]), JSON.stringify(aV));
const tAuth = logs.auth.find((l) => l.cid === "web-success-001" && l.evt === "validate").ts, tRoute = logs.gw.find((l) => l.cid === "web-success-001" && l.evt === "route").ts;
ok("la validación ocurrió ANTES del enrutamiento", tAuth <= tRoute, tAuth + " vs " + tRoute);
ok("vault recibió el token propio del auth-service", vaultReads.at(-1)?.token === "tok-auth-service" && vaultReads.at(-1)?.url === "/v1/secret/data/common");

console.log("4) Token expirado / basura / firmado con otra clave");
for (const [n, tok] of [["expirado", sign("CLIENTE", { expiresIn: -10 })], ["basura", "abc.def.ghi"], ["otra clave", jwt.sign({ role: "ADMIN" }, generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey, { algorithm: "RS256", issuer: "clients-service", expiresIn: 60 })]]) {
  m = mark(); r = await call("/api/orders", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tok }, body: "{}" });
  ok(`${n}: 401 y sin enrutar`, r.status === 401 && seen.orders.length === m.o, r.status);
}
console.log("   alg=none:");
const none = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url") + "." + Buffer.from(JSON.stringify({ role: "ADMIN", iss: "clients-service", sub: "x", exp: 9999999999 })).toString("base64url") + ".";
m = mark(); r = await call("/api/admin/users", { headers: { authorization: "Bearer " + none } });
ok("alg=none rechazado", r.status === 401);

console.log("5) Rol sin permiso (CLIENTE → /admin/users)");
m = mark(); r = await call("/api/admin/users", { headers: { authorization: "Bearer " + sign("CLIENTE"), "x-correlation-id": "web-forbid-0001" } });
ok("403 sin enrutar", r.status === 403, r.status);
ok("auth-service: DENY role_not_allowed", logs.auth.slice(m.a).some((l) => l.reason === "role_not_allowed" && l.role === "CLIENTE"));

console.log("6) Rutas inexistentes / internas");
r = await call("/api/internal/orders/o-1"); ok("/api/internal → 404", r.status === 404);
r = await call("/otra"); ok("fuera de /api → 404", r.status === 404);

console.log("7) Preflight CORS");
r = await fetch(G + "/api/orders", { method: "OPTIONS", headers: { Origin: "http://localhost:5500", "Access-Control-Request-Method": "POST" } });
ok("204 + Idempotency-Key permitido", r.status === 204 && /Idempotency-Key/.test(r.headers.get("access-control-allow-headers")));
r = await fetch(G + "/api/products", { headers: { Origin: "http://malo.example" } });
ok("origen no autorizado: sin cabeceras CORS", !r.headers.get("access-control-allow-origin"));

console.log("8) Vault caído → fail-closed");
vaultUp = false; m = mark();
r = await call("/api/orders", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + sign("CLIENTE") }, body: "{}" });
ok("503 y sin enrutar", r.status === 503 && seen.orders.length === m.o, r.status);
vaultUp = true;

console.log("9) Backend caído → 502");
r = await call("/api/clients/me", { headers: { authorization: "Bearer " + sign("CLIENTE") } });
ok("502 controlado", r.status === 502, r.status);

gw.kill(); auth.kill(); vault.close(); orders.close(); inventory.close();
console.log(`\nRESULTADO: ${pass} OK, ${fail} FALLAS`);
console.log("\n--- Ejemplo de log del gateway (cid web-success-001) ---");
logs.gw.filter((l) => l.cid === "web-success-001").forEach((l) => console.log(JSON.stringify(l)));
console.log("--- Auth service ---");
logs.auth.filter((l) => l.cid === "web-success-001").forEach((l) => console.log(JSON.stringify(l)));
process.exit(fail ? 1 : 0);
