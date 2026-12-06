// Conexión del frontend con el backend. TODAS las llamadas van al API Gateway (config.js).
// El gateway valida la sesión con el Auth Service y enruta a clients / inventory / orders / payments / graphql.
import { ApiError } from "./errores.js";
import { sesion } from "./session.js";

export const API_BASE = window.APP_CONFIG?.apiBase ?? "http://localhost:8080/api";

// Identificador de correlación: viaja en x-correlation-id por gateway, auth, backend y base de datos.
// Se muestra como "Ref. de operación" para enlazar lo que ve el usuario con los logs.
let ultimoCid = null;
export const getUltimoCid = () => ultimoCid;
const nuevoCid = () => "web-" + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(16).slice(2));

// Renovación de sesión con "single-flight": si varias llamadas reciben 401 a la vez, se renueva UNA sola vez
// (el refresh token se rota, así que usarlo dos veces cerraría la sesión).
let renovando = null;
function renovar() {
  if (!renovando) {
    renovando = (async () => {
      try {
        const r = await fetch(API_BASE + "/auth/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-correlation-id": nuevoCid() },
          body: JSON.stringify({ refreshToken: sesion.refresh }),
        });
        if (r.ok) { sesion.actualizarTokens(await r.json()); return true; }
        sesion.cerrar("expirada");          // refresh inválido o vencido
      } catch { /* sin conexión: no se cierra la sesión, solo falla esta llamada */ }
      return false;
    })().finally(() => { renovando = null; });
  }
  return renovando;
}

// api("/products", { query: { size: 50 } })  ·  api("/orders", { method: "POST", auth: true, body: {...} })
// Devuelve el JSON. Si el backend responde con error, lanza ApiError (status, code, extra).
export async function api(path, opciones = {}, esReintento = false) {
  const { method = "GET", body, auth = false, query, headers: extra } = opciones;   // extra: cabeceras adicionales (p. ej. Idempotency-Key)
  const cid = nuevoCid();
  ultimoCid = cid;

  const headers = { "x-correlation-id": cid, ...extra };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth && sesion.access) headers.Authorization = "Bearer " + sesion.access;

  const qs = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== "")).toString() : "";
  let resp;
  try {
    // body puede ser una función: se evalúa en cada intento (útil si el token cambia al renovar la sesión)
    const cuerpo = typeof body === "function" ? body() : body;
    resp = await fetch(API_BASE + path + (qs ? "?" + qs : ""), { method, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  } catch {
    throw new ApiError(0, "NETWORK", "No se pudo conectar con el servidor.", { cid });
  }

  if (resp.status === 401 && auth && !esReintento && sesion.refresh) {
    if (await renovar()) return api(path, opciones, true);
  }

  const datos = resp.status === 204 ? null : await resp.json().catch(() => null);
  if (!resp.ok) {
    throw new ApiError(resp.status, datos?.error, datos?.message ?? "Error " + resp.status, { ...(datos ?? {}), cid: resp.headers.get("x-correlation-id") ?? cid });
  }
  return datos;
}

// Consulta GraphQL (POST /graphql). GraphQL responde 200 aunque haya errores, por eso se revisa "errors".
export async function graphql(consulta, variables) {
  const r = await api("/graphql", { method: "POST", auth: true, body: { query: consulta, variables } });
  if (r?.errors?.length) {
    // Error parcial: la consulta trajo el pedido pero un subsistema (Payments o Inventory) no respondió. Se entregan los datos
    // y se informa qué campos faltan en "avisos" (por ejemplo "orderDetail.payment"); la vista decide cómo mostrarlo.
    const parciales = r.errors.filter((x) => x.extensions?.code === "SERVICE_UNAVAILABLE" && Array.isArray(x.path) && x.path.length > 1);
    if (r.data?.orderDetail && parciales.length === r.errors.length) {
      return { ...r.data, avisos: parciales.map((x) => x.path.join(".")) };
    }
    const e = r.errors[0];
    const code = e.extensions?.code;
    const status = code === "NOT_FOUND" ? 404 : code === "FORBIDDEN" ? 403 : code === "UNAUTHENTICATED" ? 401 : code === "SERVICE_UNAVAILABLE" ? 503 : 400;
    throw new ApiError(status, code ?? "GRAPHQL_ERROR", e.message ?? "No se pudo completar la consulta.", { cid: ultimoCid });
  }
  return r.data;
}
