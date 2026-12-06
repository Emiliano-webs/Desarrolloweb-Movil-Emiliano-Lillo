// Arranque de la aplicación: navegación por roles, enrutador y estado de la sesión.
import { sesion } from "./session.js";
import { carrito } from "./cart.js";
import { cargarCatalogo } from "./catalogo.js";
import { INICIO } from "./roles.js";
import { ROLES, activarCierreDialogos, h, render, toast } from "./ui.js";
import { abrirLogin, cerrarSesion } from "./views/auth.js";
import { iniciarCarrito } from "./views/checkout.js";
import { vistaMenu } from "./views/menu.js";
import { vistaCuenta } from "./views/cuenta.js";
import { vistaPedidoDetalle, vistaPedidos } from "./views/pedidos.js";
import { vistaCaja } from "./views/caja.js";
import { vistaDespacho } from "./views/despacho.js";
import { vistaAdminProductos } from "./views/admin-productos.js";
import { vistaAdminUsuarios } from "./views/admin-usuarios.js";
import { vistaAdminClientes } from "./views/admin-clientes.js";
import { vistaAdminAnular } from "./views/admin-anular.js";
import { vistaReporte } from "./views/reporte.js";
import { vistaAyuda } from "./views/ayuda.js";

const negocio = window.APP_CONFIG?.negocio ?? {};
const PUBLICO = null;   // sin restricción de rol
const C = ["CLIENTE"], A = ["ADMIN"];

// [patrón, roles permitidos, vista, título]  (":id" captura un parámetro)
const RUTAS = [
  ["menu", PUBLICO, vistaMenu, "Menú"],
  ["promos", PUBLICO, (c) => vistaMenu(c, { ancla: "promos" }), "Promociones"],
  ["ayuda", PUBLICO, vistaAyuda, "Ayuda"],
  ["cuenta", C, vistaCuenta, "Mi cuenta"],
  ["pedidos", C, vistaPedidos, "Mis pedidos"],
  ["pedidos/:id", C, vistaPedidoDetalle, "Detalle del pedido"],
  ["caja", ["CAJERO"], vistaCaja, "Caja virtual"],
  ["despacho", ["DESPACHO"], vistaDespacho, "Cola de despacho"],
  ["admin/reporte", A, vistaReporte, "Reporte de ventas"],
  ["admin/productos", A, vistaAdminProductos, "Productos"],
  ["admin/clientes", A, vistaAdminClientes, "Clientes"],
  ["admin/usuarios", A, vistaAdminUsuarios, "Usuarios"],
  ["admin/anular", A, vistaAdminAnular, "Anular compra"],
];

// Menú de navegación según el rol
const NAV = {
  tienda: [["#/menu", "Menú"], ["#/promos", "Promos"], ["#/ayuda", "Ayuda"]],
  CLIENTE: [["#/menu", "Menú"], ["#/promos", "Promos"], ["#/pedidos", "Mis pedidos"], ["#/cuenta", "Mi cuenta"], ["#/ayuda", "Ayuda"]],
  ADMIN: [["#/admin/reporte", "Reporte de ventas"], ["#/admin/productos", "Productos"], ["#/admin/clientes", "Clientes"], ["#/admin/usuarios", "Usuarios"], ["#/admin/anular", "Anular compra"], ["#/ayuda", "Ayuda"]],
  CAJERO: [["#/caja", "Caja"], ["#/ayuda", "Ayuda"]],
  DESPACHO: [["#/despacho", "Despacho"], ["#/ayuda", "Ayuda"]],
};

const vista = document.querySelector("#vista");
let limpiar = null, ticket = 0;

function coincide(patron, ruta) {
  const a = patron.split("/"), b = ruta.split("/");
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(":")) params[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return params;
}

async function navegar() {
  const mi = ++ticket;
  if (limpiar) { limpiar(); limpiar = null; }
  const ruta = (location.hash.replace(/^#\/?/, "") || "").replace(/\/$/, "");
  const rol = sesion.rol;
  if (!ruta) { location.hash = INICIO[rol] ?? "#/menu"; return; }

  let params = null;
  const def = RUTAS.find(([p]) => (params = coincide(p, ruta)));
  document.querySelector("#dlg")?.open && document.querySelector("#dlg").close();

  // Cada vista recibe un contenedor nuevo: así no se acumulan listeners entre pantallas
  const cont = document.createElement("div");
  vista.replaceChildren(cont);
  pintarMenu(ruta);

  if (!def) { render(cont, h`<h1>Página no encontrada</h1><p>La dirección no existe. <a href="#/menu">Ir al menú</a></p>`); return; }
  const [, roles, fn, titulo] = def;
  document.title = `${titulo} · ${negocio.nombre ?? "Bowling Health"}`;

  if (roles && !roles.includes(rol)) {
    if (!rol) {
      render(cont, h`<h1>Inicia sesión</h1><p>Para ver esta pantalla debes iniciar sesión.</p><button type="button" class="btn btn--primario" id="ir-login">Iniciar sesión</button>`);
      cont.querySelector("#ir-login").onclick = () => abrirLogin();
    } else {
      render(cont, h`<h1>Sin acceso</h1><p>Tu perfil (${ROLES[rol]}) no tiene permisos para esta pantalla.</p><a class="btn btn--primario" href="${INICIO[rol]}">Ir a mi inicio</a>`);
    }
    return;
  }
  try {
    const fin = await fn(cont, params);
    if (typeof fin === "function") { if (mi === ticket) limpiar = fin; else fin(); }
  } catch (e) {
    console.error(e);
    render(cont, h`<h1>Ocurrió un problema</h1><p>No pudimos mostrar esta pantalla. Inténtalo nuevamente.</p>`);
  }
  if (mi === ticket) vista.focus({ preventScroll: true });
}

function pintarMenu(ruta = "") {
  const rol = sesion.rol;
  const esPanel = rol && rol !== "CLIENTE";
  document.body.dataset.modo = esPanel ? "panel" : "tienda";
  document.querySelector("#btn-carrito").hidden = esPanel;
  const items = NAV[rol] ?? NAV.tienda;
  render(document.querySelector("#nav"), h`${items.map(([href, texto]) => h`<a href="${href}" ${"#/" + ruta === href ? 'aria-current="page" class="activo"' : ""}>${texto}</a>`)}`);
  const d = sesion.datos;
  const btn = document.querySelector("#btn-cuenta");
  btn.textContent = d ? `${esPanel ? ROLES[rol] : "Hola, " + (d.nombre ?? "cliente")} · Salir` : "Iniciar sesión";
  document.querySelector(".marca").setAttribute("href", INICIO[rol] ?? "#/menu");
}

function pintarPie() {
  render(document.querySelector("#pie"), h`<div><h2>Ubicación</h2><p>${negocio.direccion ?? ""}${negocio.comuna ? ", " + negocio.comuna : ""}</p>${negocio.horario ? h`<p>${negocio.horario}</p>` : ""}</div>`);
}

// ---- Arranque ----
document.querySelector("#marca-nombre").textContent = negocio.nombre ?? "Bowling Health";
activarCierreDialogos();
carrito.cargar();
iniciarCarrito();
pintarPie();

document.querySelector("#btn-cuenta").addEventListener("click", () => (sesion.access ? cerrarSesion() : abrirLogin()));
window.addEventListener("hashchange", navegar);
window.addEventListener("sesion-cambio", (e) => {
  if (e.detail?.tipo === "expirada") { toast("Tu sesión expiró. Inicia sesión nuevamente.", "warn", 7000); location.hash = "#/menu"; }
  pintarMenu(location.hash.replace(/^#\/?/, ""));
  if (e.detail?.tipo === "salida" || e.detail?.tipo === "expirada") navegar();
});

// El catálogo se carga una vez; así el carrito guardado se puede validar contra el menú real
cargarCatalogo().then(() => { carrito.reconciliar(); }).catch(() => { /* la vista del menú muestra el error y permite reintentar */ }).finally(navegar);
