// API GATEWAY - único punto de entrada del navegador (puerto 8080).
// Por cada petición:  1) CORS y correlación  2) si la ruta es protegida, pide validación al Auth Service
//                     3) solo si fue aprobada, enruta al microservicio dueño de la ruta  4) devuelve la respuesta.
// No contiene secretos: reenvía el Authorization del cliente y cada backend vuelve a verificarlo.
import http from "node:http";
import { randomUUID } from "node:crypto";

const PORT = Number(process.env.PORT ?? 8080);
const AUTH_URL = process.env.AUTH_URL ?? "http://auth-service:4000";
const ORIGINS = (process.env.CORS_ORIGINS ?? "http://localhost:5500,http://127.0.0.1:5500").split(",").map((o) => o.trim());
const UPSTREAM_TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS ?? 15000);
const SVC = "api-gateway";

const UPSTREAMS = {
  clients: process.env.UPSTREAM_CLIENTS ?? "http://clients:3001",
  inventory: process.env.UPSTREAM_INVENTORY ?? "http://inventory:3002",
  orders: process.env.UPSTREAM_ORDERS ?? "http://orders:3003",
  payments: process.env.UPSTREAM_PAYMENTS ?? "http://payments:3004",
  graphql: process.env.UPSTREAM_GRAPHQL ?? "http://graphql:3005",
};

// Tabla de rutas (la primera que coincide gana; de más específica a más general). Sin "/internal": no es alcanzable.
const ROUTES = [
  ["/auth", "clients"],
  ["/clients", "clients"],
  ["/admin/products", "inventory"],
  ["/admin", "clients"], // /admin/clients y /admin/users
  ["/products", "inventory"],
  ["/promos", "inventory"],
  ["/orders", "orders"],
  ["/cashier", "orders"],
  ["/sales", "orders"],
  ["/dispatch", "orders"],
  ["/payments", "payments"],
  ["/webhooks", "payments"],
  ["/graphql", "graphql"],
  ["/reports", "graphql"],
];
const routeFor = (path) => ROUTES.find(([p]) => path === p || path.startsWith(p + "/"))?.[1];

// Rutas que NO exigen sesión (el resto pasa por el Auth Service)
const PUBLIC = [
  ["POST", /^\/auth\/(register|verify-email|resend-verification|login|refresh)$/],
  ["GET", /^\/products(\/\d+)?$/],
  ["GET", /^\/promos$/],
  ["POST", /^\/webhooks\/payments$/], // la autenticidad la verifica Payments con la firma HMAC
];
const isPublic = (method, path) => PUBLIC.some(([m, re]) => m === method && re.test(path));

const log = (o) => console.log(JSON.stringify({ ts: new Date().toISOString(), svc: SVC, ...o }));

function corsHeaders(origin) {
  if (!origin || !ORIGINS.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    vary: "Origin",
    "access-control-expose-headers": "x-correlation-id",
  };
}

const server = http.createServer(async (req, res) => {
  const t0 = Date.now();
  const origin = req.headers.origin;
  const url = new URL(req.url, "http://gateway");
  const incoming = req.headers["x-correlation-id"]?.toString();
  const cid = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  const baseHeaders = { ...corsHeaders(origin), "x-correlation-id": cid };

  const reply = (status, body, extra = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...baseHeaders, ...extra });
    res.end(JSON.stringify(body));
  };

  // Preflight CORS
  if (req.method === "OPTIONS") {
    res.writeHead(ORIGINS.includes(origin ?? "") ? 204 : 403, {
      ...baseHeaders,
      "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE",
      "access-control-allow-headers": "Content-Type, Authorization, x-correlation-id, Idempotency-Key",
      "access-control-max-age": "600",
    });
    return res.end();
  }
  if (url.pathname === "/health") return reply(200, { service: SVC, status: "ok" });

  if (!url.pathname.startsWith("/api/")) {
    req.resume();
    return reply(404, { error: "NOT_FOUND", message: "Ruta no encontrada" });
  }
  const path = url.pathname.slice(4); // quita "/api"
  const method = req.method;
  const target = routeFor(path);
  log({ cid, evt: "request", method, path, origin: origin ?? "-" });

  if (!target) {
    req.resume();
    log({ cid, evt: "blocked", reason: "route_not_found", status: 404, path });
    return reply(404, { error: "NOT_FOUND", message: "Ruta no encontrada" });
  }

  // ---- 1) Validación con el Auth Service (rutas protegidas) ----
  let identity = null;
  if (!isPublic(method, path)) {
    const ta = Date.now();
    let status = 0;
    let data = null;
    try {
      const r = await fetch(AUTH_URL + "/validate", {
        headers: {
          authorization: req.headers.authorization ?? "",
          "x-original-method": method,
          "x-original-path": path,
          "x-correlation-id": cid,
        },
        signal: AbortSignal.timeout(3000),
      });
      status = r.status;
      data = await r.json().catch(() => null);
    } catch {
      status = 503;
      data = { error: "AUTH_UNAVAILABLE", message: "No se pudo validar la sesión" };
    }
    const allow = status === 200 && data?.valid === true;
    log({ cid, evt: "auth_check", target: "auth-service", method, path, result: allow ? "ALLOW" : "DENY", status, role: data?.role, ms: Date.now() - ta });
    if (!allow) {
      req.resume();
      // Fail-closed: sin aprobación del Auth Service NO se enruta
      log({ cid, evt: "blocked", reason: "auth_service_" + status, status: status === 200 ? 401 : status, routed: false, ms: Date.now() - t0 });
      return reply(status === 200 ? 401 : status, { error: data?.error ?? "UNAUTHORIZED", message: data?.message ?? "Autenticación requerida" });
    }
    identity = data;
  }

  // ---- 2) Enrutamiento al backend ----
  const upstream = new URL(UPSTREAMS[target]);
  const headers = { ...req.headers, host: upstream.host, "x-correlation-id": cid, "x-forwarded-for": req.socket.remoteAddress ?? "" };
  delete headers["x-service-token"]; // un cliente externo jamás puede presentar la identidad de servicio
  delete headers.origin;
  log({ cid, evt: "route", upstream: target, method, upstream_path: url.pathname.slice(4) + url.search, authenticated: Boolean(identity), role: identity?.role });

  const proxyReq = http.request(
    { hostname: upstream.hostname, port: upstream.port, path: path + url.search, method, headers, timeout: UPSTREAM_TIMEOUT_MS },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode ?? 502, { ...proxyRes.headers, ...baseHeaders });
      proxyRes.pipe(res);
      proxyRes.on("end", () => log({ cid, evt: "response", upstream: target, status: proxyRes.statusCode, ms: Date.now() - t0 }));
    }
  );
  proxyReq.on("timeout", () => proxyReq.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })));
  proxyReq.on("error", (e) => {
    const status = e.code === "ETIMEDOUT" ? 504 : 502;
    log({ cid, evt: "response", upstream: target, status, error: e.code ?? e.message, ms: Date.now() - t0 });
    if (!res.headersSent) reply(status, { error: "UPSTREAM_UNAVAILABLE", message: `El servicio ${target} no está disponible` });
    else res.destroy();
  });
  req.pipe(proxyReq);
});

server.listen(PORT, () => log({ evt: "start", message: `API Gateway escuchando en :${PORT}`, auth: AUTH_URL, origins: ORIGINS }));
