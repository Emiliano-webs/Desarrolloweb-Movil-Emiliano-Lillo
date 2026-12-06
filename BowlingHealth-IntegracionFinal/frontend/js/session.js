// Sesión del usuario. Access token: 15 min. Refresh token: 7 días (se rota en cada renovación).
// Se guardan en localStorage para que la sesión sobreviva a recargar la página.
// Importante: el rol guardado aquí solo sirve para mostrar el menú correcto; el backend valida el rol real en cada llamada.
const K = { acceso: "accessToken", refresco: "refreshToken", datos: "sesion" };

const leer = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const escribir = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* almacenamiento no disponible */ } };
const emitir = (tipo) => window.dispatchEvent(new CustomEvent("sesion-cambio", { detail: { tipo } }));

export const sesion = {
  get access() { return leer(K.acceso); },
  get refresh() { return leer(K.refresco); },
  get datos() {
    if (!this.access) return null;
    try { return JSON.parse(leer(K.datos)); } catch { return null; }
  },
  get rol() { return this.datos?.rol ?? null; },

  // Respuesta de /auth/login: { accessToken, refreshToken, role, mustChangePassword }
  iniciar(resp, extra = {}) {
    escribir(K.acceso, resp.accessToken);
    escribir(K.refresco, resp.refreshToken);
    escribir(K.datos, JSON.stringify({ rol: resp.role, debeCambiarClave: Boolean(resp.mustChangePassword), ...extra }));
    emitir("inicio");
  },
  // Respuesta de /auth/refresh: solo cambian los tokens
  actualizarTokens(resp) {
    escribir(K.acceso, resp.accessToken);
    escribir(K.refresco, resp.refreshToken);
  },
  actualizarDatos(extra) {
    escribir(K.datos, JSON.stringify({ ...(this.datos ?? {}), ...extra }));
    emitir("datos");
  },
  cerrar(motivo = "salida") {
    [K.acceso, K.refresco, K.datos].forEach((k) => escribir(k, null));
    emitir(motivo);
  },
};
