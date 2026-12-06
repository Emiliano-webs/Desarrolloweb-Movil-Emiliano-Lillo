// Genera los 3 escenarios del video a través del API Gateway y muestra los cid para buscar en los logs.
// Uso:  node scripts/demo-escenarios.mjs        (con el sistema levantado: docker compose up -d --build)
const GW = process.env.GATEWAY_URL ?? "http://localhost:8080/api";
const tag = Date.now().toString(36);
const cids = { ok: `demo-ok-${tag}`, sinToken: `demo-sintoken-${tag}`, rolIncorrecto: `demo-rol-${tag}` };

async function call(method, path, { body, token, cid } = {}) {
  const r = await fetch(GW + path, {
    method,
    headers: { "content-type": "application/json", ...(cid ? { "x-correlation-id": cid } : {}), ...(token ? { authorization: "Bearer " + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data };
}
const dv = (body) => { let s = 0, m = 2; for (let i = body.length - 1; i >= 0; i--) { s += Number(body[i]) * m; m = m === 7 ? 2 : m + 1; } const r = 11 - (s % 11); return r === 11 ? "0" : r === 10 ? "K" : String(r); };
const show = (t, r) => console.log(`${t.padEnd(46)} -> HTTP ${r.status}${r.data?.error ? " " + r.data.error : ""}`);

// --- Preparación: cliente nuevo (verificado) con dirección ---
const rutBody = String(10000000 + Math.floor(Math.random() * 8000000));
const email = `demo.${tag}@example.com`, password = "Clave-demo-12345";
let r = await call("POST", "/auth/register", { body: { email, password, name: "Cliente Demo", run: rutBody + "-" + dv(rutBody), phone: "+56911112222" } });
show("Preparación: registro", r);
if (!r.data?.devToken) { console.error("El backend no devolvió devToken (DEV_EXPOSE_TOKENS debe ser true). Verifica el cliente a mano."); process.exit(1); }
show("Preparación: verificación de correo", await call("POST", "/auth/verify-email", { body: { email, token: r.data.devToken } }));
r = await call("POST", "/auth/login", { body: { email, password } });
show("Preparación: login", r);
const token = r.data.accessToken;
r = await call("POST", "/clients/me/addresses", { token, body: { alias: "Casa", street: "Av. Demo", number: "123", commune: "Puente Alto", city: "Santiago" } });
show("Preparación: dirección", r);
const addressId = r.data.id;
const prods = await call("GET", "/products?size=5");
const productId = prods.data.items[0].id;

console.log("\n=== ESCENARIO 1: éxito (cliente autenticado crea pedido) ===");
r = await call("POST", "/orders", { token, cid: cids.ok, body: { addressId, items: [{ productId, quantity: 1 }] } });
show("POST /orders con token de CLIENTE", r);
console.log("   pedido:", r.data?.id, "estado:", r.data?.status, "total:", r.data?.total);

console.log("\n=== ESCENARIO 2: sin token (el gateway NO debe enrutar) ===");
show("POST /orders sin Authorization", await call("POST", "/orders", { cid: cids.sinToken, body: { addressId, items: [{ productId, quantity: 1 }] } }));

console.log("\n=== ESCENARIO 2b: rol sin permiso (CLIENTE intenta usar /admin) ===");
show("GET /admin/users con token de CLIENTE", await call("GET", "/admin/users", { token, cid: cids.rolIncorrecto }));

console.log("\nCorrelation IDs para buscar en los logs de cada contenedor:");
console.log(JSON.stringify(cids, null, 2));
console.log("\nSiguiente paso:  node scripts/evidencia.mjs " + cids.ok + "   (y lo mismo con los otros cid)");
