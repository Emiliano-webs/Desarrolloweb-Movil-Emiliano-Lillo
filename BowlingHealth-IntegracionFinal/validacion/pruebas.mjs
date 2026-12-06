// Protocolo v0.3: corrige P04 (INC08) y P22 (INC09) tras RUN01 y RUN02, y amplía P21 con el caso de Inventory detenido. Los resultados de esas ejecuciones (v0.2) se conservan.
// Implementación automatizada de las pruebas del plan (los IDs, criterios y datos de cada prueba están en plan/plan.json).
// Cada prueba separa lo ESPERADO (definido en el plan antes de ejecutar) de lo OBSERVADO.
import { randomUUID } from "node:crypto";
import { CFG, PrepError, docker, esperarSaludable, firmarWebhook, jwtAlgNone, jwtRolAlterado, puertoAbierto, runConDvErroneo, runFicticio, sqlOrders, esperar } from "./lib.mjs";

const RE_PEDIDO = /^o-\d{8}-\d{6}$/;
const ok2xx = (s) => s >= 200 && s < 300;

// ------------------------------------------------------------ utilidades de preparación
export async function crearCliente(t, etiqueta) {
  const email = `val.${etiqueta}.${Date.now().toString(36)}${randomUUID().slice(0, 4)}@example.com`;
  const password = "Clave-val-" + randomUUID().slice(0, 10);
  const c = { email, password, etiqueta };
  const reg = await t.call("POST", "/auth/register", { body: { email, password, name: `Cliente ${etiqueta}`, run: runFicticio(), phone: "+56911112222" }, etiqueta: "preparación: registro" });
  if (!ok2xx(reg.status) || !reg.data?.devToken) throw new PrepError(`No se pudo registrar al cliente ficticio (HTTP ${reg.status}). Se requiere DEV_EXPOSE_TOKENS=true.`);
  const ver = await t.call("POST", "/auth/verify-email", { body: { email, token: reg.data.devToken }, etiqueta: "preparación: verificación" });
  if (ver.status !== 200) throw new PrepError(`Verificación de correo falló (HTTP ${ver.status}).`);
  await login(t, c);
  const me = await t.call("GET", "/clients/me", { token: c.token, etiqueta: "preparación: perfil" });
  c.id = me.data?.id;
  const dir = await t.call("POST", "/clients/me/addresses", { token: c.token, body: { alias: "Casa", street: "Av. Validación", number: "100", commune: "Providencia", city: "Santiago" }, etiqueta: "preparación: dirección" });
  if (!ok2xx(dir.status)) throw new PrepError(`No se pudo crear la dirección (HTTP ${dir.status}).`);
  c.addressId = dir.data.id;
  return c;
}
export async function login(t, c) {
  const r = await t.call("POST", "/auth/login", { body: { email: c.email, password: c.password }, etiqueta: "login" });
  if (r.status !== 200) throw new PrepError(`Login falló (HTTP ${r.status}).`);
  c.token = r.data.accessToken; c.refresh = r.data.refreshToken;
  return r;
}
async function tokenAdmin(t, ctx) {
  if (ctx.adminToken) return ctx.adminToken;
  if (!CFG.adminPassword) t.bloquear("Falta ADMIN_PASSWORD (variable de entorno) para comprobar datos con una cuenta ADMIN.");
  const r = await t.call("POST", "/auth/login", { body: { email: CFG.adminEmail, password: CFG.adminPassword }, etiqueta: "preparación: login ADMIN" });
  if (r.status !== 200) t.bloquear(`Login ADMIN falló (HTTP ${r.status}).`);
  return (ctx.adminToken = r.data.accessToken);
}
const productosAdmin = async (t, tok) => (await t.call("GET", "/admin/products?size=50", { token: tok, etiqueta: "verificación: stock (ADMIN)" })).data?.items ?? [];
const stockDe = async (t, tok, id) => (await productosAdmin(t, tok)).find((p) => p.id === id)?.stock;
const totalPedidos = async (t, c) => (await t.call("GET", "/orders?size=1", { token: c.token, etiqueta: "verificación: conteo de pedidos" })).data?.total;

export async function nuevoPedido(t, ctx, c, { productId = 1, quantity = 1, headers = {} } = {}) {
  const r = await t.call("POST", "/orders", { token: c.token, headers, body: { addressId: c.addressId, items: [{ productId, quantity }] }, etiqueta: "crear pedido" });
  if (r.data?.id) ctx.creados.push({ id: r.data.id, c });
  return r;
}
async function pedidoConPago(t, ctx, c) {
  const p = await nuevoPedido(t, ctx, c);
  if (p.status !== 201) throw new PrepError(`No se pudo crear el pedido de preparación (HTTP ${p.status}).`);
  const pay = await t.call("POST", "/payments", { token: c.token, body: { orderId: p.data.id }, etiqueta: "iniciar pago" });
  if (!ok2xx(pay.status)) throw new PrepError(`No se pudo iniciar el pago de preparación (HTTP ${pay.status}).`);
  return { pedido: p.data, pago: pay.data };
}
const gql = (t, token, query, variables, etiqueta) => t.call("POST", "/graphql", { token, body: { query, variables }, etiqueta });
async function conServicioCaido(t, svc, fn) {
  if (!CFG.docker) t.bloquear(`Requiere ejecutar con --docker (detiene temporalmente el servicio ${svc}).`);
  docker(["stop", svc]);
  t.nota(`Se detuvo el contenedor ${svc} con "docker compose stop ${svc}" y se volvió a iniciar al terminar.`);
  try { await esperar(1500); await fn(); }
  finally { docker(["start", svc], { permitirFallo: true }); if (!(await esperarSaludable(svc))) t.nota(`ATENCIÓN: ${svc} no volvió a "healthy" en 120 s; revisar antes de continuar.`); }
}
const QUERY_DETALLE = `query($id: ID!) { orderDetail(id: $id) { id status total deliveryFee createdAt shipping { street number commune city } items { productId name quantity unitPrice lineTotal product { id currentPrice available category } } payment { status updatedAt } } }`;

// ------------------------------------------------------------ RC1 · catálogo (F01)
export const P01 = async (t) => {
  const r = await t.call("GET", "/products?size=50", { etiqueta: "catálogo (visitante)" });
  const items = r.data?.items ?? [];
  t.check("Catálogo público responde sin sesión", "HTTP 200", r.status === 200, r.status);
  t.check("Hay al menos 6 productos (semilla)", "items.length >= 6", items.length >= 6, items.length);
  t.check("Cada producto trae id, name y price numérico", "tipos correctos en todos", items.every((p) => Number.isInteger(p.id) && typeof p.name === "string" && typeof p.price === "number"), items.slice(0, 2));
  t.check("Ningún producto expone stock", "sin campo stock", items.every((p) => !("stock" in p)), items.some((p) => "stock" in p));
  t.check("El gateway devuelve el x-correlation-id enviado", "igual a la solicitud", r.headers["x-correlation-id"] === r.cid, r.headers["x-correlation-id"]);
  const d = await t.call("GET", "/products/1", { etiqueta: "detalle producto 1" });
  t.check("Detalle de producto existente", "HTTP 200 con id 1", d.status === 200 && d.data?.id === 1, [d.status, d.data?.id]);
  const pr = await t.call("GET", "/promos", { etiqueta: "promos" });
  t.check("Promos vigentes", "HTTP 200, arreglo con discountPct", pr.status === 200 && Array.isArray(pr.data) && pr.data.every((x) => typeof x.discountPct === "number"), [pr.status, pr.data?.length]);
};
export const P02 = async (t) => {
  const casos = [["/products/999999", 404, "producto inexistente"], ["/products/abc", 401, "id no numérico (el gateway solo publica /products/<dígitos>: el resto exige sesión)"], ["/products?size=1000", 400, "size sobre el máximo (50)"], ["/products?category=pizza", 400, "categoría inválida"], ["/products?foo=1", 400, "parámetro no permitido"], ["/products/8", 404, "producto con baja lógica (semilla id 8)"]];
  for (const [ruta, esperado, d] of casos) { const r = await t.call("GET", ruta, { etiqueta: d }); t.check(`${d}`, `HTTP ${esperado}`, r.status === esperado, [r.status, r.data?.error]); }
  const l = await t.call("GET", "/products?size=50", { etiqueta: "lista para verificar ausencias" });
  t.check("El catálogo no lista productos no disponibles ni dados de baja (ids 7 y 8)", "ids 7 y 8 ausentes", !(l.data?.items ?? []).some((p) => p.id === 7 || p.id === 8), (l.data?.items ?? []).map((p) => p.id));
  const d7 = await t.call("GET", "/products/7", { etiqueta: "detalle id 7 (no disponible)" });
  t.check("El producto no disponible se informa como available=false", "HTTP 200 y available=false", d7.status === 200 && d7.data?.available === false, [d7.status, d7.data?.available]);
};
export const P03 = async (t) => {
  await conServicioCaido(t, "inventory", async () => {
    const t0 = Date.now(); const r = await t.call("GET", "/products", { etiqueta: "catálogo con inventory detenido" });
    t.check("El gateway responde con error controlado (no se cuelga)", "502/503/504 con cuerpo JSON {error,message}, en < 20 s", [502, 503, 504].includes(r.status) && r.data?.error && Date.now() - t0 < 20000, [r.status, r.data?.error, Date.now() - t0 + " ms"]);
    t.nota("El mensaje visible en pantalla y el botón de reintento se verifican en el protocolo manual de interfaz (P29).");
  });
  const r2 = await t.call("GET", "/products", { etiqueta: "catálogo tras recuperar inventory" });
  t.check("Recuperación: el catálogo vuelve a responder", "HTTP 200", r2.status === 200, r2.status);
};

// ------------------------------------------------------------ RC2 · compra (F05, F06)
export const P04 = async (t, ctx) => {
  const adm = await tokenAdmin(t, ctx);
  const precio = (await t.call("GET", "/products/1", { etiqueta: "precio vigente" })).data?.price;
  const s0 = await stockDe(t, adm, 1); const n0 = await totalPedidos(t, ctx.A);
  const r = await nuevoPedido(t, ctx, ctx.A, { productId: 1, quantity: 2 });
  const o = r.data ?? {};
  t.check("Se crea el pedido", "HTTP 201 e id con formato o-AAAAMMDD-NNNNNN", r.status === 201 && RE_PEDIDO.test(o.id), [r.status, o.id]);
  t.check("Estado inicial", "PENDING_PAYMENT", o.status === "PENDING_PAYMENT", o.status);
  // Protocolo v0.3 (INC08): el servidor aplica la promoción vigente, por lo que el precio unitario puede ser menor que el de catálogo.
  // Se acepta únicamente el precio de catálogo o el que resulta de un descuento listado en /promos; cualquier otro valor falla.
  const promos = (await t.call("GET", "/promos", { etiqueta: "promos vigentes (para explicar el precio)" })).data;
  const precios = [precio, ...(Array.isArray(promos) ? promos : []).map((x) => Math.round(precio * (1 - x.discountPct / 100)))];
  const linea = o.items?.[0] ?? {};
  t.check("Precio unitario = precio de catálogo o con una promoción vigente de /promos", `uno de ${JSON.stringify(precios)}`, precios.includes(linea.unitPrice), linea.unitPrice);
  t.check("Subtotal = suma de (precio unitario × cantidad)", "subtotal = Σ unitPrice × quantity, con 2 unidades", linea.quantity === 2 && o.subtotal === (o.items ?? []).reduce((s, i) => s + i.unitPrice * i.quantity, 0), o.subtotal);
  t.check("Despacho y total calculados por el servidor", `fee ${CFG.deliveryFee}; total = subtotal + fee`, o.deliveryFee === CFG.deliveryFee && o.total === o.subtotal + o.deliveryFee, [o.deliveryFee, o.total]);
  t.check("El gateway devuelve el x-correlation-id enviado", "igual a la solicitud", r.headers["x-correlation-id"] === r.cid, r.headers["x-correlation-id"]);
  ctx.estado.pedidoA = o; ctx.estado.cidPedidoA = r.cid;
  // Verificación independiente de la pantalla: nueva sesión + lectura autorizada + stock en Inventory + SQL
  const sesion2 = { ...ctx.A }; await login(t, sesion2);
  const g = await t.call("GET", `/orders/${o.id}`, { token: sesion2.token, etiqueta: "lectura posterior (nueva sesión)" });
  t.check("Persistencia: una sesión nueva lee el mismo pedido", "mismo id, estado y total", g.status === 200 && g.data?.id === o.id && g.data?.status === o.status && g.data?.total === o.total, [g.status, g.data?.id, g.data?.total]);
  t.check("El pedido figura en el listado del cliente", "total de pedidos = antes + 1", (await totalPedidos(t, sesion2)) === n0 + 1, [n0]);
  const s1 = await stockDe(t, adm, 1);
  t.check("Efecto sobre inventario: stock descontado", `stock = ${s0} − 2`, s1 === s0 - 2, [s0, s1]);
  if (CFG.docker && RE_PEDIDO.test(o.id)) {
    const fila = sqlOrders(`select id, status, total from orders where id='${o.id}'`);
    t.check("Persistencia en la BD de orders (consulta SQL independiente)", `fila con ${o.id} | PENDING_PAYMENT | ${o.total}`, fila.includes(o.id) && fila.includes("PENDING_PAYMENT") && fila.includes(String(o.total)), fila);
  } else t.nota("Verificación SQL no realizada (ejecutar con --docker). La persistencia se acredita solo por lectura autorizada posterior.");
};
export const P05 = async (t, ctx) => {
  const A = ctx.A, B = ctx.B, base = { addressId: A.addressId, items: [{ productId: 1, quantity: 1 }] };
  const n0 = await totalPedidos(t, A);
  const casos = [
    ["total enviado por el cliente", { ...base, total: 1 }, 400], ["unitPrice dentro del ítem", { ...base, items: [{ productId: 1, quantity: 1, unitPrice: 1 }] }, 400],
    ["cantidad 100 (máximo 99)", { ...base, items: [{ productId: 1, quantity: 100 }] }, 400], ["cantidad 0", { ...base, items: [{ productId: 1, quantity: 0 }] }, 400],
    ["lista de ítems vacía", { ...base, items: [] }, 400], ["customerId en el cuerpo", { ...base, customerId: randomUUID() }, 400],
    ["producto no disponible (id 7)", { ...base, items: [{ productId: 7, quantity: 1 }] }, 422], ["dirección inexistente", { ...base, addressId: randomUUID() }, 404], ["dirección de otro cliente", { ...base, addressId: B.addressId }, 404],
  ];
  for (const [d, body, esperado] of casos) { const r = await t.call("POST", "/orders", { token: A.token, body, etiqueta: d }); t.check(d, `HTTP ${esperado}`, r.status === esperado, [r.status, r.data?.error]); }
  t.check("Ningún rechazo creó pedidos", "total de pedidos = antes", (await totalPedidos(t, A)) === n0, [n0]);
  if (CFG.adminPassword) { const adm = await tokenAdmin(t, ctx); const s = await stockDe(t, adm, 1); t.extras.stock1 = s; t.nota("Stock del producto 1 registrado tras los rechazos (compararlo con el de P04 si se ejecutan seguidas)."); }
};
export const P06 = async (t, ctx) => {
  const adm = await tokenAdmin(t, ctx); const A = ctx.A, key = randomUUID();
  const n0 = await totalPedidos(t, A), s0 = await stockDe(t, adm, 1);
  const r1 = await nuevoPedido(t, ctx, A, { productId: 1, quantity: 1, headers: { "Idempotency-Key": key } });
  const r2 = await nuevoPedido(t, ctx, A, { productId: 1, quantity: 1, headers: { "Idempotency-Key": key } });
  t.check("Primera solicitud crea el pedido", "HTTP 201", r1.status === 201, r1.status);
  t.check("El reintento con la misma Idempotency-Key devuelve el pedido original", "2xx y mismo id", ok2xx(r2.status) && r2.data?.id === r1.data?.id, [r2.status, r1.data?.id, r2.data?.id]);
  t.check("No se creó un segundo pedido", "total de pedidos = antes + 1", (await totalPedidos(t, A)) === n0 + 1, [n0 + 1]);
  t.check("El stock se apartó una sola vez", `stock = ${s0} − 1`, (await stockDe(t, adm, 1)) === s0 - 1, s0);
  const r3 = await t.call("POST", "/orders", { token: A.token, headers: { "Idempotency-Key": key }, body: { addressId: A.addressId, items: [{ productId: 1, quantity: 3 }] }, etiqueta: "misma clave, cuerpo distinto" });
  t.check("Misma clave con cuerpo distinto se rechaza", "HTTP 4xx (sin pedido nuevo)", r3.status >= 400 && r3.status < 500, r3.status);
  if (r3.data?.id) ctx.creados.push({ id: r3.data.id, c: A });
  t.nota("Si el backend no implementa Idempotency-Key (línea base declarada en el README), esta prueba debe FALLAR: el segundo POST crea otro pedido. El pedido duplicado se anula en la limpieza.");
};
export const P07 = async (t, ctx) => {
  const adm = await tokenAdmin(t, ctx); const A = ctx.A;
  const cand = (await productosAdmin(t, adm)).filter((p) => p.available && !p.deletedAt && p.stock < 99).sort((a, b) => a.stock - b.stock)[0];
  if (!cand) t.bloquear("No hay un producto disponible con stock < 99: no se puede pedir 'stock + 1' dentro del límite de cantidad.");
  const n0 = await totalPedidos(t, A), q = cand.stock + 1;
  const r = await nuevoPedido(t, ctx, A, { productId: cand.id, quantity: q });
  t.check(`Pedir ${q} unidades del producto ${cand.id} (stock ${cand.stock}) se rechaza`, "HTTP 422", r.status === 422, [r.status, r.data?.error]);
  t.check("El stock no cambió", `stock = ${cand.stock}`, (await stockDe(t, adm, cand.id)) === cand.stock, cand.stock);
  t.check("No se creó pedido", "total de pedidos = antes", (await totalPedidos(t, A)) === n0, n0);
};
export const P08 = async (t, ctx) => {
  const A = ctx.A, p = await nuevoPedido(t, ctx, A);
  if (p.status !== 201) t.bloquear(`No se pudo crear el pedido de preparación (HTTP ${p.status}).`);
  const id = p.data.id;
  const a = await t.call("POST", "/payments", { token: A.token, body: { orderId: id }, etiqueta: "iniciar pago" });
  t.check("Inicia el pago", "HTTP 2xx, status PENDING, checkoutUrl http(s)", ok2xx(a.status) && a.data?.status === "PENDING" && /^https?:\/\//.test(a.data?.checkoutUrl ?? ""), [a.status, a.data?.status]);
  const b = await t.call("POST", "/payments", { token: A.token, body: { orderId: id }, etiqueta: "reintento de inicio de pago" });
  t.check("Reintentar no crea otro pago", "mismo paymentId", b.data?.paymentId === a.data?.paymentId, [a.data?.paymentId, b.data?.paymentId]);
  const c = await t.call("POST", "/payments", { token: A.token, body: { orderId: id, amount: 1 }, etiqueta: "monto enviado por el cliente" });
  t.check("El cliente no puede enviar el monto", "HTTP 400", c.status === 400, [c.status, c.data?.error]);
  const g = await t.call("GET", `/payments/${id}`, { token: A.token, etiqueta: "consulta posterior del pago" });
  t.check("Consulta posterior coincide", "PENDING y mismo paymentId", g.status === 200 && g.data?.status === "PENDING" && g.data?.paymentId === a.data?.paymentId, [g.status, g.data?.status]);
  const o = await t.call("GET", `/orders/${id}`, { token: A.token, etiqueta: "estado del pedido" });
  t.check("El pedido sigue PENDING_PAYMENT hasta que llegue el webhook", "PENDING_PAYMENT", o.data?.status === "PENDING_PAYMENT", o.data?.status);
  ctx.estado.pedidoPagoA = p.data;
  t.nota("La pasarela es un doble de prueba: checkoutUrl apunta a un dominio de ejemplo. No se demuestra interoperabilidad con un proveedor real.");
};
const eventoWebhook = (pago, pedido, extra = {}) => ({ eventId: "evt-" + randomUUID().slice(0, 12), paymentId: pago.paymentId, status: "APPROVED", amount: pedido.total, currency: pedido.currency ?? "CLP", ...extra });
async function enviarWebhook(t, ev, { firma = true, ts, etiqueta } = {}) {
  const raw = JSON.stringify(ev);
  const h = { "content-type": "application/json", ...(firma ? firmarWebhook(CFG.webhookSecret, raw, ts) : { "x-timestamp": String(Math.floor(Date.now() / 1000)), "x-signature": "sha256=" + "0".repeat(64) }) };
  return t.call("POST", "/webhooks/payments", { crudo: raw, headers: h, etiqueta });
}
const exigirSecreto = (t) => { if (!CFG.webhookSecret) t.bloquear("Falta PAYMENT_WEBHOOK_SECRET (variable de entorno) para firmar el webhook del doble de pasarela."); };
export const P09 = async (t, ctx) => {
  exigirSecreto(t); const A = ctx.A, { pedido, pago } = await pedidoConPago(t, ctx, A);
  const w = await enviarWebhook(t, eventoWebhook(pago, pedido), { etiqueta: "webhook APPROVED firmado" });
  t.check("El webhook firmado se acepta", "HTTP 200 {received:true}", w.status === 200 && w.data?.received === true, [w.status, w.data]);
  let o; for (let i = 0; i < 10; i++) { o = await t.call("GET", `/orders/${pedido.id}`, { token: A.token, etiqueta: "estado del pedido" }); if (o.data?.status === "PAID") break; await esperar(500); }
  t.check("El pedido pasa a PAID", "PAID", o.data?.status === "PAID", o.data?.status);
  const g = await t.call("GET", `/payments/${pedido.id}`, { token: A.token, etiqueta: "estado del pago" });
  t.check("El pago queda APPROVED", "APPROVED", g.data?.status === "APPROVED", g.data?.status);
  if (CFG.docker) { const f = sqlOrders(`select id, status from orders where id='${pedido.id}'`); t.check("BD de orders refleja PAID (SQL)", "fila con PAID", f.includes("PAID"), f); }
  ctx.estado.pedidoPagado = pedido;
  t.nota("El webhook lo firma el propio script con el secreto de entorno (doble de pasarela): demuestra el contrato interno, no la integración con un proveedor real.");
};
export const P10 = async (t, ctx) => {
  exigirSecreto(t); const A = ctx.A;
  const a = await pedidoConPago(t, ctx, A);
  const w1 = await enviarWebhook(t, eventoWebhook(a.pago, a.pedido), { firma: false, etiqueta: "firma inválida" });
  t.check("Firma inválida se rechaza", "HTTP 401", w1.status === 401, [w1.status, w1.data?.error]);
  const w2 = await enviarWebhook(t, eventoWebhook(a.pago, a.pedido), { ts: Math.floor(Date.now() / 1000) - 900, etiqueta: "timestamp vencido (15 min)" });
  t.check("Evento con timestamp fuera de tolerancia se rechaza", "HTTP 401", w2.status === 401, [w2.status, w2.data?.error]);
  const o1 = await t.call("GET", `/orders/${a.pedido.id}`, { token: A.token, etiqueta: "estado tras rechazos" });
  t.check("Sin efectos: el pedido sigue PENDING_PAYMENT", "PENDING_PAYMENT", o1.data?.status === "PENDING_PAYMENT", o1.data?.status);
  const w3 = await enviarWebhook(t, eventoWebhook(a.pago, a.pedido, { amount: a.pedido.total + 1 }), { etiqueta: "monto distinto" });
  const p3 = await t.call("GET", `/payments/${a.pedido.id}`, { token: A.token, etiqueta: "estado del pago tras monto distinto" });
  const o3 = await t.call("GET", `/orders/${a.pedido.id}`, { token: A.token, etiqueta: "estado del pedido tras monto distinto" });
  t.check("Monto distinto: el pago queda AMOUNT_MISMATCH", "AMOUNT_MISMATCH", p3.data?.status === "AMOUNT_MISMATCH", [w3.status, p3.data?.status]);
  t.check("Monto distinto: el pedido NO pasa a PAID", "PENDING_PAYMENT", o3.data?.status === "PENDING_PAYMENT", o3.data?.status);
  const b = await pedidoConPago(t, ctx, A), ev = eventoWebhook(b.pago, b.pedido);
  const d1 = await enviarWebhook(t, ev, { etiqueta: "evento válido (1ª entrega)" }), d2 = await enviarWebhook(t, ev, { etiqueta: "mismo eventId (reentrega)" });
  t.check("La reentrega del mismo eventId se marca como duplicada", "HTTP 200 con duplicate:true", d1.status === 200 && d2.status === 200 && d2.data?.duplicate === true, [d1.data, d2.data]);
  const ob = await t.call("GET", `/orders/${b.pedido.id}`, { token: A.token, etiqueta: "estado tras reentrega" });
  t.check("El pedido quedó PAID una sola vez", "PAID", ob.data?.status === "PAID", ob.data?.status);
};
export const P11 = async (t, ctx) => {
  const adm = await tokenAdmin(t, ctx); const A = ctx.A;
  for (const svc of ["inventory", "clients"]) {
    const n0 = await totalPedidos(t, A), s0 = await stockDe(t, adm, 1);
    await conServicioCaido(t, svc, async () => {
      const r = await t.call("POST", "/orders", { token: A.token, body: { addressId: A.addressId, items: [{ productId: 1, quantity: 1 }] }, etiqueta: `crear pedido con ${svc} detenido` });
      t.check(`Con ${svc} detenido el pedido falla de forma controlada`, "HTTP 502/503/504 con {error,message}", [502, 503, 504].includes(r.status) && r.data?.error, [r.status, r.data?.error]);
    });
    if (svc === "clients") await login(t, A);
    t.check(`Sin efectos tras el fallo (${svc})`, "mismos pedidos y mismo stock", (await totalPedidos(t, A)) === n0 && (await stockDe(t, adm, 1)) === s0, [n0, s0]);
    const ok = await nuevoPedido(t, ctx, A);
    t.check(`Recuperación (${svc}): el pedido se crea al volver el servicio`, "HTTP 201", ok.status === 201, ok.status);
    t.check(`Recuperación (${svc}): stock descontado una sola vez`, `stock = ${s0} − 1`, (await stockDe(t, adm, 1)) === s0 - 1, s0);
  }
};

// ------------------------------------------------------------ RC3 · acceso protegido (F03, F07, F15)
export const P12 = async (t, ctx) => {
  const A = { ...ctx.A }; await login(t, A);
  const ped = ctx.estado.pedidoA ?? (await nuevoPedido(t, ctx, ctx.A)).data;
  const l = await t.call("GET", "/orders?size=50", { token: A.token, etiqueta: "mis pedidos" });
  t.check("El listado propio responde", "HTTP 200", l.status === 200, l.status);
  t.check("Incluye el pedido creado antes", ped?.id, (l.data?.items ?? []).some((x) => x.orderId === ped?.id), (l.data?.items ?? []).length);
  const d = await t.call("GET", `/orders/${ped?.id}`, { token: A.token, etiqueta: "detalle propio" });
  t.check("Detalle propio", "HTTP 200, mismo id y total", d.status === 200 && d.data?.id === ped?.id && d.data?.total === ped?.total, [d.status, d.data?.id]);
  t.check("No se filtra customerId", "sin customerId", !("customerId" in (d.data ?? {})), Object.keys(d.data ?? {}));
  t.check("El gateway devuelve el x-correlation-id enviado", "igual a la solicitud", d.headers["x-correlation-id"] === d.cid, d.headers["x-correlation-id"]);
};
export const P13 = async (t, ctx) => {
  const sin = await t.call("GET", "/orders", { etiqueta: "sin Authorization" });
  t.check("Sin sesión", "HTTP 401", sin.status === 401, [sin.status, sin.data?.error]);
  const mal = await t.call("GET", "/orders", { token: "abc.def.ghi", etiqueta: "token mal formado" });
  t.check("Token mal formado", "HTTP 401", mal.status === 401, mal.status);
  const adm = await t.call("GET", "/admin/users", { token: jwtAlgNone(), etiqueta: "token alg=none" });
  t.check("Token sin firma (alg=none) con rol ADMIN", "HTTP 401", adm.status === 401, adm.status);
  const alt = await t.call("GET", "/admin/users", { token: jwtRolAlterado(ctx.A.token), etiqueta: "token con rol alterado y firma original" });
  t.check("Token con rol alterado (firma no coincide)", "HTTP 401", alt.status === 401, alt.status);
  const C = await crearCliente(t, "refresh");
  const old = C.refresh;
  const r1 = await t.call("POST", "/auth/refresh", { body: { refreshToken: old }, etiqueta: "renovar sesión" });
  t.check("Renovación con refresh token válido", "HTTP 200 con tokens nuevos distintos", r1.status === 200 && r1.data?.refreshToken && r1.data.refreshToken !== old, r1.status);
  const r2 = await t.call("POST", "/auth/refresh", { body: { refreshToken: old }, etiqueta: "reutilizar refresh token ya rotado" });
  t.check("Un refresh token ya usado se rechaza (rotación)", "HTTP 401", r2.status === 401, [r2.status, r2.data?.error]);
  const lo = await t.call("POST", "/auth/logout", { token: r1.data?.accessToken, body: { refreshToken: r1.data?.refreshToken }, etiqueta: "cerrar sesión" });
  const r3 = await t.call("POST", "/auth/refresh", { body: { refreshToken: r1.data?.refreshToken }, etiqueta: "renovar tras logout" });
  t.check("Tras cerrar sesión el refresh token queda revocado", "logout 2xx y refresh 401", ok2xx(lo.status) && r3.status === 401, [lo.status, r3.status]);
  t.nota("Access token EXPIRADO (15 min) no se fuerza aquí: se verifica en el protocolo manual P17.");
};
export const P14 = async (t, ctx) => {
  const A = ctx.A, d = new Date().toISOString(), h = new Date(Date.now() - 864e5).toISOString();
  const casos = [["GET", "/admin/users"], ["GET", "/admin/clients"], ["PUT", "/admin/products/1/availability", { available: false }], ["GET", "/dispatch/orders"], ["GET", "/cashier/orders"], ["GET", `/reports/sales?desde=${h}&hasta=${d}`]];
  for (const [m, ruta, body] of casos) { const r = await t.call(m, ruta, { token: A.token, body, etiqueta: `CLIENTE → ${m} ${ruta.split("?")[0]}` }); t.check(`CLIENTE no puede ${m} ${ruta.split("?")[0]}`, "HTTP 403", r.status === 403, [r.status, r.data?.error]); }
  const p = await t.call("GET", "/products/1", { etiqueta: "verificar que el producto 1 no cambió" });
  t.check("Ninguna modificación indebida", "producto 1 sigue available=true", p.data?.available === true, p.data?.available);
};
export const P15 = async (t, ctx) => {
  const { A, B } = ctx; const ped = ctx.estado.pedidoPagoA ?? (await pedidoConPago(t, ctx, A)).pedido, id = ped.id;
  const o = await t.call("GET", `/orders/${id}`, { token: B.token, etiqueta: "B lee pedido de A" });
  t.check("Pedido ajeno responde como inexistente", "HTTP 404 sin datos del pedido", o.status === 404 && !("total" in (o.data ?? {})) && !("items" in (o.data ?? {})), [o.status, Object.keys(o.data ?? {})]);
  const p = await t.call("POST", "/payments", { token: B.token, body: { orderId: id }, etiqueta: "B inicia pago de pedido de A" });
  t.check("No se puede pagar un pedido ajeno", "HTTP 404", p.status === 404, p.status);
  const g = await t.call("GET", `/payments/${id}`, { token: B.token, etiqueta: "B consulta pago de A" });
  t.check("No se puede consultar el pago ajeno", "HTTP 404", g.status === 404, g.status);
  const c = await t.call("POST", `/orders/${id}/cancellation`, { token: B.token, body: { reason: "intento sobre pedido ajeno" }, etiqueta: "B intenta anular pedido de A" });
  t.check("No se puede anular un pedido ajeno", "HTTP 404", c.status === 404, c.status);
  const q = await gql(t, B.token, QUERY_DETALLE, { id }, "B consulta pedido de A por GraphQL");
  t.check("GraphQL: pedido ajeno = NOT_FOUND y sin datos", "errors[0].code NOT_FOUND y data.orderDetail nulo", q.data?.errors?.[0]?.extensions?.code === "NOT_FOUND" && !q.data?.data?.orderDetail, [q.status, q.data?.errors?.[0]?.extensions?.code]);
  const a = await t.call("GET", `/orders/${id}`, { token: A.token, etiqueta: "A verifica que su pedido no cambió" });
  t.check("El pedido de A no fue modificado", `estado ${ped.status}`, a.status === 200 && a.data?.status === ped.status, a.data?.status);
};
export const P16 = async (t) => {
  t.check("El gateway (8080) es alcanzable", "puerto abierto", await puertoAbierto("127.0.0.1", 8080), true);
  for (const [nombre, puerto] of [["clients", 3001], ["inventory", 3002], ["orders", 3003], ["payments", 3004], ["graphql", 3005], ["auth-service", 4000], ["vault", 8200], ["db-orders (5434)", 5434], ["db-inventory (5432)", 5432]]) {
    const abierto = await puertoAbierto("127.0.0.1", puerto);
    t.check(`${nombre}: puerto ${puerto} no accesible desde el anfitrión`, "sin conexión", !abierto, abierto ? "ABIERTO" : "cerrado");
  }
  const i = await t.call("GET", "/internal/orders/o-20260101-000001", { etiqueta: "ruta /internal por el gateway" });
  t.check("El gateway no enruta /internal", "HTTP 404", i.status === 404, i.status);
  t.nota("Un puerto cerrado en localhost no prueba aislamiento desde otras máquinas; se declara como control del entorno local Docker (red internal).");
};

// ------------------------------------------------------------ RC4 · GraphQL (F07, F08, F14)
export const P18 = async (t, ctx) => {
  const A = ctx.A, ped = ctx.estado.pedidoPagoA ?? (await pedidoConPago(t, ctx, A)).pedido;
  const q = await gql(t, A.token, QUERY_DETALLE, { id: ped.id }, "orderDetail (CLIENTE dueño)");
  const d = q.data?.data?.orderDetail;
  t.check("Responde sin errores", "HTTP 200, sin errors[]", q.status === 200 && !q.data?.errors, [q.status, q.data?.errors?.[0]?.message]);
  t.check("Datos de Orders", "id/total/shipping del pedido", d?.id === ped.id && d?.total === ped.total && d?.shipping?.street, [d?.id, d?.total]);
  t.check("Datos de Inventory (producto vigente)", "items[0].product con currentPrice numérico", typeof d?.items?.[0]?.product?.currentPrice === "number", d?.items?.[0]?.product);
  t.check("Datos de Payments", "payment.status PENDING (o APPROVED)", ["PENDING", "APPROVED"].includes(d?.payment?.status), d?.payment);
  const r = await t.call("GET", `/orders/${ped.id}`, { token: A.token, etiqueta: "contraste REST" });
  t.check("Coincide con la lectura REST", "mismo estado y total", r.data?.status === d?.status && r.data?.total === d?.total, [r.data?.status, d?.status]);
  t.check("El esquema no expone run ni customerId", "consulta con 'run' devuelve error de validación", (await gql(t, A.token, `query { orderDetail(id:"${ped.id}") { id run } }`, undefined, "campo run inexistente")).data?.errors?.length > 0, true);
};
export const P19 = async (t, ctx) => {
  const { A, B } = ctx, adm = await tokenAdmin(t, ctx); const ped = ctx.estado.pedidoPagoA ?? (await pedidoConPago(t, ctx, A)).pedido;
  const s = await t.call("POST", "/graphql", { body: { query: QUERY_DETALLE, variables: { id: ped.id } }, etiqueta: "sin sesión" });
  t.check("Sin sesión", "HTTP 401", s.status === 401, s.status);
  const aj = await gql(t, B.token, QUERY_DETALLE, { id: ped.id }, "CLIENTE ajeno");
  t.check("CLIENTE ajeno", "NOT_FOUND", aj.data?.errors?.[0]?.extensions?.code === "NOT_FOUND", aj.data?.errors?.[0]?.extensions?.code);
  const ad = await gql(t, adm, QUERY_DETALLE, { id: ped.id }, "ADMIN lee pedido ajeno");
  t.check("ADMIN puede leer cualquier pedido", "orderDetail.id = pedido", ad.data?.data?.orderDetail?.id === ped.id, ad.data?.data?.orderDetail?.id);
  const h = new Date().toISOString(), d = new Date(Date.now() - 864e5).toISOString();
  const rep = await gql(t, A.token, `query($a: DateTime!, $b: DateTime!) { salesReport(desde: $a, hasta: $b) { totalSales } }`, { a: d, b: h }, "CLIENTE pide salesReport");
  t.check("CLIENTE no accede a salesReport", "FORBIDDEN", rep.data?.errors?.[0]?.extensions?.code === "FORBIDDEN", rep.data?.errors?.[0]?.extensions?.code);
};
export const P20 = async (t, ctx) => {
  const A = ctx.A, id = (ctx.estado.pedidoA ?? { id: "o-20260101-000001" }).id;
  const ok = await gql(t, A.token, `query { ${Array.from({ length: 5 }, (_, i) => `a${i}: orderDetail(id: "${id}") { id }`).join(" ")} }`, undefined, "control: 5 alias (10 campos)");
  t.check("Control dentro del límite", "sin QUERY_TOO_COSTLY", ok.data?.errors?.[0]?.extensions?.code !== "QUERY_TOO_COSTLY", ok.data?.errors?.[0]?.extensions?.code ?? "sin error");
  const gr = await gql(t, A.token, `query { ${Array.from({ length: 31 }, (_, i) => `a${i}: orderDetail(id: "${id}") { id }`).join(" ")} }`, undefined, "31 alias (62 campos > 60)");
  t.check("Consulta sobre el límite de campos se rechaza", "errors[0].code QUERY_TOO_COSTLY y sin datos", gr.data?.errors?.[0]?.extensions?.code === "QUERY_TOO_COSTLY" && !gr.data?.data, [gr.status, gr.data?.errors?.[0]?.extensions?.code]);
  t.nota("El límite de profundidad (5) no puede excederse con el esquema actual (la profundidad máxima natural es 4: orderDetail → items → product → campo). Solo se comprueba el límite de campos (60). Declarado como limitación.");
};
export const P21 = async (t, ctx) => {
  const A = ctx.A, { pedido } = await pedidoConPago(t, ctx, A);
  const control = await gql(t, A.token, QUERY_DETALLE, { id: pedido.id }, "control: Payments disponible");
  t.check("Control: con Payments disponible hay pago", "payment no nulo", control.data?.data?.orderDetail?.payment?.status === "PENDING", control.data?.data?.orderDetail?.payment?.status);
  await conServicioCaido(t, "payments", async () => {
    const r = await gql(t, A.token, QUERY_DETALLE, { id: pedido.id }, "orderDetail con payments detenido");
    t.check("Degradación controlada: el pedido igual se entrega", "HTTP 200 y orderDetail.id", r.status === 200 && r.data?.data?.orderDetail?.id === pedido.id, [r.status, r.data?.data?.orderDetail?.id]);
    t.check("La respuesta NO presenta el fallo como información completa", "errors[] con señal parcial (p. ej. SERVICE_UNAVAILABLE) cuando payment es null", r.data?.data?.orderDetail?.payment === null ? (r.data?.errors?.length ?? 0) > 0 : true, { payment: r.data?.data?.orderDetail?.payment, errors: r.data?.errors?.length ?? 0 });
    t.nota("Si 'payment' llega null y errors[] está vacío, la interfaz no puede distinguir 'sin pago iniciado' de 'Payments no disponible'. Confirmar en pantalla con el protocolo manual P31.");
  });
  // Protocolo v0.3: se agrega el caso de Inventory detenido, pendiente desde la sección 10.6 de la Solemne 2 (brecha heredada).
  const CON_PRODUCTO = `query($id: ID!) { orderDetail(id: $id) { id payment { status } items { productId product { currentPrice } } } }`;
  await conServicioCaido(t, "inventory", async () => {
    const r = await gql(t, A.token, CON_PRODUCTO, { id: pedido.id }, "orderDetail con inventory detenido");
    const it = r.data?.data?.orderDetail?.items?.[0];
    t.check("Inventory detenido: el pedido igual se entrega", "HTTP 200 y orderDetail.id", r.status === 200 && r.data?.data?.orderDetail?.id === pedido.id, [r.status, r.data?.data?.orderDetail?.id]);
    t.check("Inventory detenido: product null viene con señal de error parcial", "errors[] con SERVICE_UNAVAILABLE cuando product es null", it?.product === null ? (r.data?.errors ?? []).some((e) => e.extensions?.code === "SERVICE_UNAVAILABLE") : true, { product: it?.product ?? null, errors: (r.data?.errors ?? []).map((e) => e.extensions?.code) });
  });
};

// ------------------------------------------------------------ otros flujos con validación básica
export const P22 = async (t) => {
  const email = `val.reg.${Date.now().toString(36)}@example.com`, password = "Clave-val-" + randomUUID().slice(0, 10);
  const body = { email, password, name: "Cliente Registro", run: runFicticio(), phone: "+56911112222" };
  const casos = [["RUN con dígito verificador incorrecto", { ...body, run: runConDvErroneo() }], ["contraseña de menos de 10 caracteres", { ...body, password: "corta1" }], ["campo role=ADMIN no permitido", { ...body, role: "ADMIN" }]];
  for (const [d, b] of casos) { const r = await t.call("POST", "/auth/register", { body: b, etiqueta: d }); t.check(`Registro rechazado: ${d}`, "HTTP 400", r.status === 400, [r.status, r.data?.error]); }
  const reg = await t.call("POST", "/auth/register", { body, etiqueta: "registro válido" });
  if (!ok2xx(reg.status) || !reg.data?.devToken) t.bloquear(`Registro válido sin devToken (HTTP ${reg.status}); requiere DEV_EXPOSE_TOKENS=true.`);
  const pre = await t.call("POST", "/auth/login", { body: { email, password }, etiqueta: "login antes de verificar" });
  t.check("No se puede iniciar sesión sin verificar el correo", "HTTP 403", pre.status === 403, [pre.status, pre.data?.error]);
  const malo = await t.call("POST", "/auth/verify-email", { body: { email, token: "x".repeat(40) }, etiqueta: "verificación con token incorrecto" });
  t.check("Token de verificación incorrecto", "HTTP 4xx", malo.status >= 400 && malo.status < 500, malo.status);
  const v = await t.call("POST", "/auth/verify-email", { body: { email, token: reg.data.devToken }, etiqueta: "verificación correcta" });
  t.check("Verificación correcta", "HTTP 200 VERIFIED", v.status === 200, [v.status, v.data]);
  const v2 = await t.call("POST", "/auth/verify-email", { body: { email, token: reg.data.devToken }, etiqueta: "reutilizar token de verificación" });
  t.check("El token de verificación es de un solo uso", "HTTP 4xx", v2.status >= 400 && v2.status < 500, v2.status);
  const l = await t.call("POST", "/auth/login", { body: { email, password }, etiqueta: "login tras verificar" });
  t.check("Login tras verificar", "HTTP 200, role CLIENTE", l.status === 200 && l.data?.role === "CLIENTE", [l.status, l.data?.role]);
  const dup = await t.call("POST", "/auth/register", { body, etiqueta: "registro duplicado" });
  t.check("Registro duplicado no revela si el correo existe", "2xx sin devToken", ok2xx(dup.status) && !dup.data?.devToken, [dup.status, "devToken" in (dup.data ?? {})]);
  const me = await t.call("GET", "/clients/me", { token: l.data?.accessToken, etiqueta: "perfil" });
  // Protocolo v0.3 (INC09): el servicio devuelve el campo runMasked; la versión anterior leía "run" y fallaba por un defecto de la prueba.
  t.check("El RUN se devuelve enmascarado", "runMasked con *** y ningún campo run sin enmascarar", /\*\*\*/.test(me.data?.runMasked ?? "") && !("run" in (me.data ?? {})), me.data?.runMasked);
};
export const P28 = async (t, ctx) => {
  const adm = await tokenAdmin(t, ctx), hasta = new Date(), desde = new Date(Date.now() - 7 * 864e5);
  const ok = await t.call("GET", `/reports/sales?desde=${desde.toISOString()}&hasta=${hasta.toISOString()}`, { token: adm, etiqueta: "reporte 7 días" });
  t.check("Reporte válido", "HTTP 200 con totalSales/totalAmount numéricos y byDay arreglo", ok.status === 200 && typeof ok.data?.totalSales === "number" && typeof ok.data?.totalAmount === "number" && Array.isArray(ok.data?.byDay), [ok.status, ok.data?.totalSales]);
  const largo = await t.call("GET", `/reports/sales?desde=${new Date(Date.now() - 400 * 864e5).toISOString()}&hasta=${hasta.toISOString()}`, { token: adm, etiqueta: "rango de 400 días" });
  t.check("Rango mayor a 366 días", "HTTP 400", largo.status === 400, [largo.status, largo.data?.error]);
  const inv = await t.call("GET", `/reports/sales?desde=${hasta.toISOString()}&hasta=${desde.toISOString()}`, { token: adm, etiqueta: "desde > hasta" });
  t.check("desde posterior a hasta", "HTTP 400", inv.status === 400, inv.status);
  const sin = await t.call("GET", "/reports/sales", { token: adm, etiqueta: "sin parámetros" });
  t.check("Sin parámetros", "HTTP 400", sin.status === 400, sin.status);
};

export const AUTOMATIZADAS = { P01, P02, P03, P04, P05, P06, P07, P08, P09, P10, P11, P12, P13, P14, P15, P16, P18, P19, P20, P21, P22, P28 };
// Orden de ejecución: las que crean estado (P04, P08) van antes de las que lo reutilizan (P12, P15, P18, P19)
export const ORDEN = ["P01", "P02", "P22", "P04", "P05", "P06", "P07", "P08", "P09", "P10", "P12", "P13", "P14", "P15", "P16", "P18", "P19", "P20", "P28", "P03", "P11", "P21"];
