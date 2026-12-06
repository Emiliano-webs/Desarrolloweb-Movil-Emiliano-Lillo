// Pantalla de inicio de cada rol (el backend valida el rol real en cada llamada; esto solo guía la navegación).
export const INICIO = { CLIENTE: "#/menu", ADMIN: "#/admin/reporte", CAJERO: "#/caja", DESPACHO: "#/despacho" };
export const irAlInicio = (rol) => { location.hash = INICIO[rol] ?? "#/menu"; };
