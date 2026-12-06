// Conexion del frontend con el backend.
// TODAS las llamadas van al API Gateway (config.js). El gateway valida la sesion con el Auth Service y
// enruta a clients / inventory / orders / payments segun la ruta; el navegador nunca habla con ellos directo.
const API_BASE = (window.APP_CONFIG && window.APP_CONFIG.apiBase) || "http://localhost:8080/api";
const API = {
  clients:   API_BASE,   // /auth/*, /clients/me/*
  inventory: API_BASE,   // /products, /promos
  orders:    API_BASE,   // /orders
  payments:  API_BASE    // /payments
};

// Identificador de correlacion: viaja en el header x-correlation-id por gateway, auth, backend y base de datos.
// Permite enlazar lo que se ve en Network (F12) con los logs de cada contenedor.
let ultimoCid = null;
function nuevoCid() {
  return "web-" + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(16).slice(2));
}

// Manejo de la sesion. El access token dura 15 minutos y el refresh token 7 dias.
// Se guardan en localStorage para que la sesion sobreviva a recargar la pagina.
const sesion = {
  get access()  { return localStorage.getItem("accessToken"); },
  get refresh() { return localStorage.getItem("refreshToken"); },

  guardar(tokens) {
    localStorage.setItem("accessToken", tokens.accessToken);
    localStorage.setItem("refreshToken", tokens.refreshToken);
  },

  borrar() {
    localStorage.removeItem("accessToken");
    localStorage.removeItem("refreshToken");
    localStorage.removeItem("usuario");
  }
};

// Funcion unica para llamar al backend.
//   base:   uno de los valores de API
//   path:   ruta del servicio, por ejemplo "/products"
//   opciones.body: objeto, o funcion que devuelve el objeto (se evalua en cada intento)
//   opciones.auth: true agrega el token de sesion y renueva el acceso si caduco
// Devuelve el JSON de la respuesta. Si el backend responde con error, lanza un Error
// con las propiedades "status" y "code" (por ejemplo 401 / "INVALID_CREDENTIALS").
async function api(base, path, opciones = {}, esReintento = false) {
  const { method = "GET", body, auth = false } = opciones;

  const cid = nuevoCid();
  ultimoCid = cid;
  const headers = { "Content-Type": "application/json", "x-correlation-id": cid };
  if (auth && sesion.access) headers.Authorization = "Bearer " + sesion.access;

  const cuerpo = typeof body === "function" ? body() : body;

  let respuesta;
  try {
    respuesta = await fetch(base + path, {
      method,
      headers,
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
    });
  } catch (error) {
    throw Object.assign(new Error("No se pudo conectar con el servidor."), { status: 0, code: "NETWORK" });
  }

  // Si el access token caduco, se pide uno nuevo con el refresh token y se repite la llamada una sola vez
  if (respuesta.status === 401 && auth && !esReintento && sesion.refresh) {
    const renovado = await renovarSesion();
    if (renovado) return api(base, path, opciones, true);
  }

  const datos = respuesta.status === 204 ? null : await respuesta.json().catch(() => null);

  if (!respuesta.ok) {
    throw Object.assign(
      new Error(datos?.message ?? "Error " + respuesta.status),
      { status: respuesta.status, code: datos?.error }
    );
  }
  return datos;
}

// Cambia el refresh token por un par de tokens nuevos (el backend invalida el anterior)
async function renovarSesion() {
  try {
    const r = await fetch(API.clients + "/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-correlation-id": nuevoCid() },
      body: JSON.stringify({ refreshToken: sesion.refresh })
    });
    if (r.ok) {
      sesion.guardar(await r.json());
      return true;
    }
  } catch (error) {
    // sin conexion: se trata igual que una sesion vencida
  }
  sesion.borrar();
  // Avisa a script.js para que actualice el boton "Log In"
  window.dispatchEvent(new Event("sesion-expirada"));
  return false;
}
