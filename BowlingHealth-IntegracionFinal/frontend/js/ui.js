// Utilidades de interfaz: plantillas seguras, formato, mensajes, ventanas, paginación e impresión.

// ---- Plantillas con escape automático (todo valor interpolado se escapa salvo que sea "raw") ----
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ""));
export function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const toHtml = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(toHtml).join("") : v === null || v === undefined || v === false ? "" : esc(v));
export const h = (strings, ...vals) => raw(strings.reduce((out, s, i) => out + s + (i < vals.length ? toHtml(vals[i]) : ""), ""));
export const render = (el, tpl) => { el.innerHTML = tpl instanceof Raw ? tpl.s : esc(tpl); return el; };

// ---- Formato ----
const clp = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
export const fmtPrecio = (n) => clp.format(Number(n) || 0);
const TZ = "America/Santiago";
export const fmtFecha = (iso) => iso ? new Intl.DateTimeFormat("es-CL", { dateStyle: "medium", timeZone: TZ }).format(new Date(iso)) : "—";
export const fmtFechaHora = (iso) => iso ? new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short", timeZone: TZ }).format(new Date(iso)) : "—";

// ---- Estados de pedido y de usuarios ----
export const ESTADOS = {
  PENDING_PAYMENT: { texto: "Pendiente de pago", clase: "warn" },
  PAID: { texto: "Pagado", clase: "info" },
  SOLD: { texto: "Vendido", clase: "info" },
  IN_PREPARATION: { texto: "En preparación", clase: "info" },
  READY: { texto: "Listo para despacho", clase: "ok" },
  OUT_FOR_DELIVERY: { texto: "En reparto", clase: "ok" },
  DELIVERED: { texto: "Entregado", clase: "ok" },
  CANCELLED: { texto: "Anulado", clase: "error" },
};
export const ESTADOS_PAGO = {
  PENDING: { texto: "Pendiente", clase: "warn" },
  APPROVED: { texto: "Aprobado", clase: "ok" },
  REJECTED: { texto: "Rechazado", clase: "error" },
  AMOUNT_MISMATCH: { texto: "Monto no coincide", clase: "error" },
  REFUNDED: { texto: "Reembolsado", clase: "info" },
};
export const ESTADOS_USUARIO = {
  ACTIVE: { texto: "Activo", clase: "ok" },
  PENDING_VERIFICATION: { texto: "Correo sin verificar", clase: "warn" },
  DISABLED: { texto: "Deshabilitado", clase: "error" },
};
export const ROLES = { CLIENTE: "Cliente", ADMIN: "Administrador / Dueño", CAJERO: "Cajero virtual", DESPACHO: "Encargado de despacho" };
export const badge = (mapa, clave) => {
  const e = mapa[clave] ?? { texto: clave ?? "—", clase: "info" };
  return h`<span class="badge badge--${e.clase}">${e.texto}</span>`;
};
export const CATEGORIAS = { bowls: "Bowls", wraps: "Wraps", ensaladas: "Ensaladas" };
export const etiquetaCategoria = (c) => CATEGORIAS[c] ?? (c ? c[0].toUpperCase() + c.slice(1) : "Otros");

// ---- Mensajes ----
export function mensaje(el, texto, esError = false) {
  if (!el) return;
  el.textContent = texto || "";
  el.classList.toggle("mensaje--error", Boolean(esError && texto));
}
export function toast(texto, tipo = "ok", ms = 5000) {
  const cont = document.querySelector("#toasts");
  const t = document.createElement("div");
  t.className = "toast toast--" + tipo;
  t.textContent = texto;
  cont.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

// ---- Botones ocupados: evita doble clic mientras se espera al servidor ----
export async function ocupado(boton, fn) {
  if (!boton || boton.disabled) return;
  const original = boton.textContent;
  boton.disabled = true;
  boton.textContent = "Procesando…";
  try { return await fn(); }
  finally { boton.disabled = false; boton.textContent = original; }
}

// ---- Ventanas ----
const dlg = () => document.querySelector("#dlg");
export function abrirModal(titulo, contenido, { ancho } = {}) {
  const d = dlg();
  d.querySelector("#dlg-titulo").textContent = titulo;
  d.style.setProperty("--ancho", ancho || "520px");
  const cuerpo = d.querySelector("#dlg-cuerpo");
  render(cuerpo, contenido);
  if (!d.open) d.showModal();
  return cuerpo;
}
export const cerrarModal = () => { if (dlg().open) dlg().close(); };

export function confirmar(texto, { titulo = "Confirmar", aceptar = "Aceptar", peligro = false } = {}) {
  return new Promise((resolve) => {
    const d = document.querySelector("#dlg-confirmar");
    d.querySelector("#confirmar-titulo").textContent = titulo;
    d.querySelector("#confirmar-texto").textContent = texto;
    const si = d.querySelector("#confirmar-si");
    const no = d.querySelector("#confirmar-no");
    si.textContent = aceptar;
    si.className = "btn " + (peligro ? "btn--peligro" : "btn--primario");
    const fin = (v) => { si.onclick = no.onclick = null; d.onclose = null; if (d.open) d.close(); resolve(v); };
    si.onclick = () => fin(true);
    no.onclick = () => fin(false);
    d.onclose = () => fin(false);
    d.showModal();
  });
}

// Cierra cualquier <dialog> con la ✕ o al hacer clic sobre el fondo oscuro
export function activarCierreDialogos() {
  document.querySelectorAll("dialog").forEach((d) => {
    d.addEventListener("click", (e) => {
      if (e.target === d || e.target.closest("[data-cerrar]")) d.close();
    });
  });
}

// ---- Formularios ----
export const valores = (form) => Object.fromEntries(new FormData(form).entries());
export function errorCampo(form, nombre, texto) {
  const campo = form.elements[nombre];
  if (!campo) return;
  campo.setAttribute("aria-invalid", texto ? "true" : "false");
  let aviso = campo.parentElement.querySelector(".campo__error");
  if (!aviso) {
    aviso = document.createElement("small");
    aviso.className = "campo__error";
    campo.insertAdjacentElement("afterend", aviso);
  }
  aviso.textContent = texto || "";
}
export const limpiarErrores = (form) => [...form.elements].forEach((c) => c.name && errorCampo(form, c.name, ""));

// ---- Paginación ----
export function paginador(cont, { page, size, total }, alCambiar) {
  const paginas = Math.max(1, Math.ceil(total / size));
  if (paginas <= 1) { cont.innerHTML = total ? `<p class="nota">${total} resultado${total === 1 ? "" : "s"}</p>` : ""; return; }
  render(cont, h`<div class="paginador">
    <button type="button" class="btn btn--secundario" data-p="${page - 1}" ${page <= 1 ? "disabled" : ""}>← Anterior</button>
    <span>Página ${page} de ${paginas} · ${total} resultados</span>
    <button type="button" class="btn btn--secundario" data-p="${page + 1}" ${page >= paginas ? "disabled" : ""}>Siguiente →</button>
  </div>`);
  cont.querySelectorAll("[data-p]").forEach((b) => b.addEventListener("click", () => alCambiar(Number(b.dataset.p))));
}

// ---- Impresión (boletas y órdenes de despacho) ----
export function imprimir(contenido) {
  const area = document.querySelector("#print-area");
  render(area, contenido);
  const limpiar = () => { area.innerHTML = ""; document.body.classList.remove("imprimiendo"); window.removeEventListener("afterprint", limpiar); };
  window.addEventListener("afterprint", limpiar);
  document.body.classList.add("imprimiendo");
  window.print();
}

// ---- Descarga de archivos generados en el navegador ----
export function descargar(nombre, texto, tipo = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob(["\uFEFF" + texto], { type: tipo }));
  const a = Object.assign(document.createElement("a"), { href: url, download: nombre });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const estadoCargando = (texto = "Cargando…") => h`<p class="vacio" role="status">${texto}</p>`;
export const vacio = (texto) => h`<p class="vacio">${texto}</p>`;

// ---- Campos de formulario reutilizables ----
const attrs = (o) => raw(Object.entries(o).filter(([, v]) => v !== false && v !== undefined && v !== null).map(([k, v]) => (v === true ? k : `${k}="${esc(v)}"`)).join(" "));
export const campo = ({ name, etiqueta, tipo = "text", valor = "", ayuda = "", ...resto }) => h`
  <div class="campo">
    <label for="f-${name}">${etiqueta}</label>
    <input id="f-${name}" name="${name}" type="${tipo}" value="${valor}" ${attrs(resto)}>
    ${ayuda ? h`<small class="ayuda">${ayuda}</small>` : ""}
  </div>`;
export const campoSelect = ({ name, etiqueta, opciones, valor = "", ayuda = "", ...resto }) => h`
  <div class="campo">
    <label for="f-${name}">${etiqueta}</label>
    <select id="f-${name}" name="${name}" ${attrs(resto)}>
      ${opciones.map(([v, t]) => h`<option value="${v}" ${String(v) === String(valor) ? "selected" : ""}>${t}</option>`)}
    </select>
    ${ayuda ? h`<small class="ayuda">${ayuda}</small>` : ""}
  </div>`;
export const campoTexto = ({ name, etiqueta, valor = "", ayuda = "", ...resto }) => h`
  <div class="campo">
    <label for="f-${name}">${etiqueta}</label>
    <textarea id="f-${name}" name="${name}" rows="3" ${attrs(resto)}>${valor}</textarea>
    ${ayuda ? h`<small class="ayuda">${ayuda}</small>` : ""}
  </div>`;

// Muestra los errores devueltos por validar() junto a cada campo. Devuelve true si hay errores.
export function mostrarErrores(form, errores) {
  limpiarErrores(form);
  const nombres = Object.keys(errores);
  nombres.forEach((n) => errorCampo(form, n, errores[n]));
  if (nombres.length) form.elements[nombres[0]]?.focus();
  return nombres.length > 0;
}
