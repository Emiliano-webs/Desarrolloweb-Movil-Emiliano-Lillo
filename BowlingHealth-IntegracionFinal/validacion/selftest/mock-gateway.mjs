// GATEWAY SIMULADO solo para comprobar la lógica de la suite de validación (no es tu sistema).
// Replica el contrato leído del código del proyecto. Modos:  --baseline (sin Idempotency-Key)  |  --patched (con Idempotency-Key)
import http from "node:http";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

const PORT = Number(process.env.MOCK_PORT ?? 18080), PARCHADO = process.argv.includes("--patched");
const ADMIN = { email: "admin@bowlinghealth.cl", password: process.env.ADMIN_PASSWORD ?? "adm-pass" }, SECRET = process.env.PAYMENT_WEBHOOK_SECRET ?? "whsec", JWT = "mock-jwt-secret", FEE = 1500;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), sign = (s) => createHmac("sha256", JWT).update(s).digest("base64url");
const mkJwt = (u) => { const h = b64({ alg: "HS256" }), p = b64({ sub: u.id, role: u.role, exp: Math.floor(Date.now() / 1000) + 900, jti: randomUUID() }); return `${h}.${p}.${sign(h + "." + p)}`; };
const dvOk = (run) => { const m = /^(\d{7,8})-([\dK])$/.exec(run); if (!m) return false; let s = 0, k = 2; for (let i = m[1].length - 1; i >= 0; i--) { s += +m[1][i] * k; k = k === 7 ? 2 : k + 1; } const r = 11 - (s % 11); return (r === 11 ? "0" : r === 10 ? "K" : String(r)) === m[2]; };

const users = new Map([[ADMIN.email, { id: randomUUID(), email: ADMIN.email, password: ADMIN.password, role: "ADMIN", verified: true, name: "Admin" }]]);
const refresh = new Map(), vtokens = new Map(), addresses = new Map(), orders = new Map(), idem = new Map(), payments = new Map(), events = new Set();
const products = new Map([1, 2, 3, 4, 5, 6, 7, 8].map((id) => [id, { id, name: `Producto ${id}`, description: "d", price: 4000 + id * 500, stock: id <= 6 ? 20 : 5, category: "bowls", imageUrl: null, available: id !== 7, deletedAt: id === 8 ? "x" : null }]));
let seq = 0;

const authUser = (req) => { const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? ""); if (!m) return null; const [h, p, s] = m[1].split("."); if (!s || sign(h + "." + p) !== s) return null; try { const c = JSON.parse(Buffer.from(p, "base64url").toString()); return c.exp * 1000 > Date.now() ? { id: c.sub, role: c.role } : null; } catch { return null; } };
const pub = (p) => ({ id: p.id, name: p.name, description: p.description, price: p.price, category: p.category, imageUrl: p.imageUrl, available: p.available });
const strict = (o, allowed) => o && typeof o === "object" && Object.keys(o).every((k) => allowed.includes(k));
const publicOrder = (o) => { const { customerId, idemKey, ...r } = o; return r; };

async function handle(req, res, url, body, raw) {
  const cid = req.headers["x-correlation-id"] ?? randomUUID(), q = url.searchParams, path = url.pathname.replace(/^\/api/, ""), m = req.method;
  const send = (s, d, extra = {}) => { res.writeHead(s, { "content-type": "application/json", "x-correlation-id": cid, ...extra }); res.end(d === undefined ? "" : JSON.stringify(d)); };
  const err = (s, error, message = error) => send(s, { error, message });
  if (path.startsWith("/internal")) return err(404, "NOT_FOUND");
  const publicas = [["POST", /^\/auth\/(register|verify-email|login|refresh)$/], ["GET", /^\/products(\/\d+)?$/], ["GET", /^\/promos$/], ["POST", /^\/webhooks\/payments$/]];
  const esPublica = publicas.some(([mm, re]) => mm === m && re.test(path));
  const u = authUser(req);
  if (!esPublica && !u) return err(401, "UNAUTHORIZED");
  const rol = (...r) => { if (!r.includes(u.role)) { err(403, "FORBIDDEN"); return false; } return true; };

  // ---- auth ----
  if (m === "POST" && path === "/auth/register") {
    const b = body ?? {};
    if (!strict(b, ["email", "password", "name", "run", "phone"]) || !/^\S+@\S+$/.test(b.email ?? "") || (b.password ?? "").length < 10 || !dvOk(b.run) || !/^\+?\d{8,15}$/.test(b.phone ?? "")) return err(400, "VALIDATION_ERROR");
    if (users.has(b.email)) return send(202, { message: "Si los datos son válidos, recibirás instrucciones." });
    users.set(b.email, { id: randomUUID(), ...b, role: "CLIENTE", verified: false }); const tk = randomUUID() + randomUUID(); vtokens.set(b.email, tk);
    return send(202, { message: "Si los datos son válidos, recibirás instrucciones.", devToken: tk });
  }
  if (m === "POST" && path === "/auth/verify-email") { const us = users.get(body?.email); if (!us || vtokens.get(body.email) !== body.token) return err(400, "INVALID_TOKEN"); vtokens.delete(body.email); us.verified = true; return send(200, { status: "VERIFIED" }); }
  if (m === "POST" && path === "/auth/login") {
    const us = users.get(body?.email); if (!us || us.password !== body.password) return err(401, "INVALID_CREDENTIALS"); if (!us.verified) return err(403, "EMAIL_NOT_VERIFIED");
    const rt = randomUUID(); refresh.set(rt, us); return send(200, { accessToken: mkJwt(us), refreshToken: rt, expiresIn: 900, role: us.role });
  }
  if (m === "POST" && path === "/auth/refresh") { const us = refresh.get(body?.refreshToken); if (!us) return err(401, "INVALID_REFRESH_TOKEN"); refresh.delete(body.refreshToken); const rt = randomUUID(); refresh.set(rt, us); return send(200, { accessToken: mkJwt(us), refreshToken: rt, role: us.role }); }
  if (m === "POST" && path === "/auth/logout") { refresh.delete(body?.refreshToken); return send(204); }

  // ---- clientes ----
  if (path === "/clients/me" && m === "GET") { if (!rol("CLIENTE")) return; const us = [...users.values()].find((x) => x.id === u.id); return send(200, { id: us.id, name: us.name, email: us.email, run: "12.345.***-5" }); }
  if (path === "/clients/me/addresses" && m === "POST") { if (!rol("CLIENTE")) return; const a = { id: randomUUID(), owner: u.id, ...body }; addresses.set(a.id, a); return send(201, { id: a.id }); }

  // ---- catálogo ----
  if (m === "GET" && path === "/products") {
    const ks = [...q.keys()]; if (ks.some((k) => !["category", "page", "size"].includes(k)) || (q.get("size") && +q.get("size") > 50) || (q.get("category") && !["bowls", "wraps", "ensaladas"].includes(q.get("category")))) return err(400, "VALIDATION_ERROR");
    const items = [...products.values()].filter((p) => p.available && !p.deletedAt).map(pub); return send(200, { items, page: 1, size: 20, total: items.length });
  }
  let mm;
  if ((mm = /^\/products\/(.+)$/.exec(path)) && m === "GET") { const p = products.get(Number(mm[1])); return !p || p.deletedAt ? err(404, "NOT_FOUND") : send(200, pub(p)); }
  if (path === "/promos") return send(200, [{ id: 1, title: "2x1", description: "x", discountPct: 15, productIds: [1] }]);
  if (path === "/admin/products" && m === "GET") { if (!rol("ADMIN")) return; return send(200, { items: [...products.values()], page: 1, size: 50, total: products.size }); }
  if (/^\/admin\//.test(path)) { if (!rol("ADMIN")) return; return send(200, { items: [] }); }
  if (/^\/(dispatch|cashier)\//.test(path)) { if (!rol(path.startsWith("/dispatch") ? "DESPACHO" : "CAJERO")) return; return send(200, { items: [] }); }

  // ---- pedidos ----
  if (path === "/orders" && m === "POST") {
    if (!rol("CLIENTE")) return; const b = body ?? {};
    if (!strict(b, ["addressId", "items", "notes"]) || !Array.isArray(b.items) || !b.items.length || !b.items.every((i) => strict(i, ["productId", "quantity"]) && Number.isInteger(i.quantity) && i.quantity >= 1 && i.quantity <= 99)) return err(400, "VALIDATION_ERROR");
    const key = req.headers["idempotency-key"], hash = JSON.stringify(b);
    if (PARCHADO && key) { const prev = idem.get(u.id + key); if (prev) return prev.hash === hash ? send(200, publicOrder(orders.get(prev.id))) : err(422, "IDEMPOTENCY_KEY_REUSED"); }
    const a = addresses.get(b.addressId); if (!a || a.owner !== u.id) return err(404, "NOT_FOUND");
    for (const it of b.items) { const p = products.get(it.productId); if (!p || !p.available || p.deletedAt || p.stock < it.quantity) return err(422, "UNPROCESSABLE"); }
    const lines = b.items.map((it) => { const p = products.get(it.productId); p.stock -= it.quantity; return { productId: it.productId, name: p.name, quantity: it.quantity, unitPrice: p.price, lineTotal: p.price * it.quantity }; });
    const sub = lines.reduce((s, l) => s + l.lineTotal, 0), id = `o-20260101-${String(++seq).padStart(6, "0")}`;
    const o = { id, customerId: u.id, status: "PENDING_PAYMENT", subtotal: sub, deliveryFee: FEE, total: sub + FEE, currency: "CLP", shipping: { street: a.street, number: a.number, commune: a.commune, city: a.city }, items: lines, createdAt: new Date().toISOString() };
    orders.set(id, o); if (PARCHADO && key) idem.set(u.id + key, { hash, id }); return send(201, publicOrder(o));
  }
  if (path === "/orders" && m === "GET") { if (!rol("CLIENTE")) return; const l = [...orders.values()].filter((o) => o.customerId === u.id).map((o) => ({ orderId: o.id, status: o.status, total: o.total })); return send(200, { items: l, page: 1, size: 50, total: l.length }); }
  if ((mm = /^\/orders\/([^/]+)$/.exec(path)) && m === "GET") { if (!rol("CLIENTE")) return; const o = orders.get(mm[1]); return !o || o.customerId !== u.id ? err(404, "NOT_FOUND") : send(200, publicOrder(o)); }
  if ((mm = /^\/orders\/([^/]+)\/cancellation$/.exec(path)) && m === "POST") {
    const o = orders.get(mm[1]); if (!o || (u.role === "CLIENTE" && o.customerId !== u.id)) return err(404, "NOT_FOUND");
    if (o.status === "CANCELLED") return err(409, "INVALID_STATE"); o.items.forEach((l) => (products.get(l.productId).stock += l.quantity)); o.status = "CANCELLED"; return send(200, { orderId: o.id, status: "CANCELLED" });
  }

  // ---- pagos ----
  if (path === "/payments" && m === "POST") {
    if (!rol("CLIENTE")) return; if (!strict(body, ["orderId"])) return err(400, "VALIDATION_ERROR");
    const o = orders.get(body.orderId); if (!o || o.customerId !== u.id) return err(404, "NOT_FOUND"); if (o.status !== "PENDING_PAYMENT") return err(409, "INVALID_STATE");
    let p = [...payments.values()].find((x) => x.orderId === o.id && ["PENDING", "APPROVED"].includes(x.status));
    if (p) return send(200, { paymentId: p.id, orderId: o.id, status: p.status, checkoutUrl: "https://pasarela.example/checkout/" + p.id });
    p = { id: "pay-" + randomUUID(), orderId: o.id, amount: o.total, currency: o.currency, status: "PENDING" }; payments.set(p.id, p);
    return send(201, { paymentId: p.id, orderId: o.id, status: "PENDING", checkoutUrl: "https://pasarela.example/checkout/" + p.id });
  }
  if ((mm = /^\/payments\/([^/]+)$/.exec(path)) && m === "GET") { if (!rol("CLIENTE")) return; const p = [...payments.values()].reverse().find((x) => x.orderId === mm[1] && orders.get(x.orderId)?.customerId === u.id); return p ? send(200, { paymentId: p.id, orderId: p.orderId, status: p.status }) : err(404, "NOT_FOUND"); }
  if (path === "/webhooks/payments" && m === "POST") {
    const ts = Number(req.headers["x-timestamp"]), sig = String(req.headers["x-signature"] ?? "").replace("sha256=", "");
    const exp = createHmac("sha256", SECRET).update(`${ts}.`).update(raw).digest("hex");
    if (!Number.isInteger(ts) || Math.abs(Date.now() / 1000 - ts) > 300 || sig.length !== exp.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) return err(401, "INVALID_SIGNATURE");
    if (events.has(body.eventId)) return send(200, { received: true, duplicate: true }); events.add(body.eventId);
    const p = payments.get(body.paymentId); if (p && p.status === "PENDING") { if (body.amount !== p.amount) p.status = "AMOUNT_MISMATCH"; else if (body.status === "APPROVED") { p.status = "APPROVED"; orders.get(p.orderId).status = "PAID"; } else p.status = "REJECTED"; }
    return send(200, { received: true });
  }

  // ---- GraphQL y reportes ----
  if (path === "/graphql" && m === "POST") {
    const qs = body?.query ?? "", gerr = (code, message) => send(200, { errors: [{ message, extensions: { code } }], data: null });
    if (/salesReport/.test(qs)) return u.role === "ADMIN" ? send(200, { data: { salesReport: { totalSales: 0 } } }) : gerr("FORBIDDEN", "Sin permisos");
    if (/\brun\b/.test(qs)) return send(200, { errors: [{ message: 'Cannot query field "run" on type "OrderDetail".' }] });
    if (((qs.match(/orderDetail\(/g) ?? []).length * 2) > 60) return send(200, { errors: [{ message: "Consulta demasiado costosa", extensions: { code: "QUERY_TOO_COSTLY" } }] });
    const id = body?.variables?.id ?? /orderDetail\(id:\s*"([^"]+)"/.exec(qs)?.[1], o = orders.get(id);
    if (!o || (u.role === "CLIENTE" && o.customerId !== u.id)) return gerr("NOT_FOUND", "Pedido no encontrado");
    const pay = [...payments.values()].find((x) => x.orderId === id);
    const d = { ...publicOrder(o), items: o.items.map((l) => ({ ...l, product: { id: String(l.productId), currentPrice: l.unitPrice, available: true, category: "bowls" } })), payment: pay ? { status: pay.status, updatedAt: new Date().toISOString() } : null };
    return send(200, qs.includes("a0:") ? { data: { a0: d } } : { data: { orderDetail: d } });
  }
  if (path === "/reports/sales" && m === "GET") {
    if (!rol("ADMIN")) return; const d = new Date(q.get("desde")), h = new Date(q.get("hasta"));
    if (!q.get("desde") || !q.get("hasta") || isNaN(d) || (h - d) / 864e5 > 366 || h < d) return err(400, "VALIDATION_ERROR"); return send(200, { totalSales: 0, totalAmount: 0, byDay: [] });
  }
  return err(404, "NOT_FOUND");
}

http.createServer((req, res) => {
  const chunks = []; req.on("data", (c) => chunks.push(c));
  req.on("end", async () => { const raw = Buffer.concat(chunks); let body = null; try { body = raw.length ? JSON.parse(raw.toString()) : null; } catch {} try { await handle(req, res, new URL(req.url, "http://x"), body, raw); } catch (e) { res.writeHead(500); res.end(String(e)); } });
}).listen(PORT, () => console.log(`mock-gateway (${PARCHADO ? "PARCHADO" : "LÍNEA BASE"}) en :${PORT}`));
