// AUTH SERVICE
// El API Gateway le pregunta GET /validate antes de enrutar cualquier ruta protegida.
//  - Autenticación: verifica el JWT RS256 (firma, emisor, expiración) con la clave pública que obtiene de Vault.
//  - Autorización: comprueba que el rol del token puede usar el método y la ruta solicitados.
// Respuestas: 200 {valid:true,...} | 401 (sin token / token inválido) | 403 (rol sin permiso).
import http from "node:http";
import { readFileSync } from "node:fs";
import jwt from "jsonwebtoken";

const PORT = Number(process.env.PORT ?? 4000);
const VAULT_ADDR = process.env.VAULT_ADDR ?? "http://vault:8200";
const VAULT_PATH = process.env.VAULT_PATH ?? "common";
const KEY_TTL_MS = Number(process.env.VAULT_KEY_TTL_MS ?? 0); // 0 = consulta a Vault en cada validación (modo demostración)
const SVC = "auth-service";

const log = (o) => console.log(JSON.stringify({ ts: new Date().toISOString(), svc: SVC, ...o }));

// ---- Secret Manager: clave pública del emisor de tokens ----
let cached = { key: null, at: 0 };
function vaultToken() {
  return (process.env.VAULT_TOKEN ?? readFileSync(process.env.VAULT_TOKEN_FILE, "utf8")).trim();
}
async function publicKey(cid) {
  if (cached.key && KEY_TTL_MS > 0 && Date.now() - cached.at < KEY_TTL_MS) return cached.key;
  const t0 = Date.now();
  const r = await fetch(`${VAULT_ADDR}/v1/secret/data/${VAULT_PATH}`, {
    headers: { "X-Vault-Token": vaultToken(), "x-correlation-id": cid ?? "-" },
    signal: AbortSignal.timeout(3000),
  });
  log({ cid, evt: "vault_read", path: "secret/" + VAULT_PATH, secret: "JWT_PUBLIC_KEY_B64", status: r.status, ms: Date.now() - t0 });
  if (!r.ok) throw new Error("vault_" + r.status);
  const b64 = (await r.json()).data.data.JWT_PUBLIC_KEY_B64;
  cached = { key: Buffer.from(b64, "base64").toString("utf8"), at: Date.now() };
  return cached.key;
}

// ---- Autorización gruesa por rol (el backend aplica además su propia autorización fina) ----
const ANY = ["CLIENTE", "ADMIN", "CAJERO", "DESPACHO"];
const POLICY = [
  { m: "*", re: /^\/auth\/logout$/, roles: ANY },
  { m: "*", re: /^\/clients\/me(\/|$)/, roles: ["CLIENTE"] },
  { m: "*", re: /^\/admin(\/|$)/, roles: ["ADMIN"] },
  { m: "POST", re: /^\/orders\/[^/]+\/cancellation$/, roles: ["CLIENTE", "ADMIN"] },
  { m: "*", re: /^\/orders(\/|$)/, roles: ["CLIENTE"] },
  { m: "GET", re: /^\/sales\/[^/]+\/receipt$/, roles: ["CAJERO", "ADMIN", "CLIENTE"] },
  { m: "*", re: /^\/(cashier|sales)(\/|$)/, roles: ["CAJERO"] },
  { m: "*", re: /^\/dispatch(\/|$)/, roles: ["DESPACHO"] },
  { m: "*", re: /^\/payments(\/|$)/, roles: ["CLIENTE"] },
  { m: "*", re: /^\/graphql$/, roles: ANY },
  { m: "*", re: /^\/reports(\/|$)/, roles: ["ADMIN"] },
];
const rolesFor = (method, path) =>
  POLICY.find((p) => (p.m === "*" || p.m === method) && p.re.test(path))?.roles ?? ANY; // sin regla: basta estar autenticado

const send = (res, status, body, cid) => {
  res.writeHead(status, { "content-type": "application/json", ...(cid ? { "x-correlation-id": cid } : {}) });
  res.end(JSON.stringify(body));
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/health") return send(res, 200, { service: SVC, status: "ok" });
  if (url.pathname !== "/validate" || req.method !== "GET") return send(res, 404, { error: "NOT_FOUND" });

  const cid = req.headers["x-correlation-id"]?.toString();
  const method = (req.headers["x-original-method"] ?? "GET").toString().toUpperCase();
  const path = (req.headers["x-original-path"] ?? "/").toString();
  const base = { cid, evt: "validate", method, path };

  const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
  if (!m) {
    log({ ...base, verdict: "DENY", status: 401, reason: "missing_token" });
    return send(res, 401, { valid: false, error: "UNAUTHORIZED", message: "Autenticación requerida" }, cid);
  }

  let claims;
  try {
    const key = await publicKey(cid);
    claims = jwt.verify(m[1], key, { algorithms: ["RS256"], issuer: "clients-service" });
  } catch (e) {
    if (String(e.message).startsWith("vault_") || e.name === "TimeoutError" || e.cause) {
      log({ ...base, verdict: "DENY", status: 503, reason: "secret_manager_unavailable" });
      return send(res, 503, { valid: false, error: "SECRET_MANAGER_UNAVAILABLE", message: "No se pudo verificar la identidad" }, cid);
    }
    log({ ...base, verdict: "DENY", status: 401, reason: e.name === "TokenExpiredError" ? "token_expired" : "invalid_token" });
    return send(res, 401, { valid: false, error: "UNAUTHORIZED", message: "Token inválido o expirado" }, cid);
  }

  const allowed = rolesFor(method, path);
  if (!allowed.includes(claims.role)) {
    log({ ...base, verdict: "DENY", status: 403, reason: "role_not_allowed", role: claims.role, allowed });
    return send(res, 403, { valid: false, error: "FORBIDDEN", message: "No tienes permisos para esta operación" }, cid);
  }
  log({ ...base, verdict: "ALLOW", status: 200, authn: "jwt_rs256_ok", authz: "role_ok", role: claims.role, sub: String(claims.sub) });
  send(res, 200, { valid: true, sub: String(claims.sub), role: claims.role, jti: claims.jti }, cid);
});

server.listen(PORT, () => log({ evt: "start", message: `Auth Service escuchando en :${PORT}`, vault: VAULT_ADDR, key_ttl_ms: KEY_TTL_MS }));
