// Mis pedidos (cliente): seguimiento, pago pendiente y anulación de compra (CU7 · RF 3).
import { api } from "../api.js";
import { mensajeAmigable } from "../errores.js";
import { ESTADOS, ESTADOS_PAGO, abrirModal, badge, campoTexto, cerrarModal, estadoCargando, fmtFechaHora, fmtPrecio, h, mensaje, ocupado, paginador, raw, render, toast, valores, vacio } from "../ui.js";
import { iniciarPago, mostrarPago } from "./checkout.js";

const FLUJO = ["PENDING_PAYMENT", "PAID", "SOLD", "IN_PREPARATION", "READY", "OUT_FOR_DELIVERY", "DELIVERED"];
export const ANULABLES = ["PENDING_PAYMENT", "PAID", "SOLD"];

// ---------------- Listado ----------------
export async function vistaPedidos(cont) {
  let page = 1, status = "";
  render(cont, h`
    <h1>Mis pedidos</h1>
    <div class="barra">
      <label for="f-estado">Estado</label>
      <select id="f-estado"><option value="">Todos</option>${Object.entries(ESTADOS).map(([k, v]) => h`<option value="${k}">${v.texto}</option>`)}</select>
      <button type="button" class="btn btn--secundario" id="actualizar">Actualizar</button>
    </div>
    <div id="tabla">${estadoCargando()}</div><div id="pag"></div>`);

  const cargar = async () => {
    const tabla = cont.querySelector("#tabla");
    try {
      const r = await api("/orders", { auth: true, query: { page, size: 10, status } });
      render(tabla, r.items.length ? h`<div class="tabla-wrap"><table class="tabla tabla--apilable">
        <thead><tr><th>N° de pedido</th><th>Fecha</th><th>Estado</th><th class="num">Total</th><th></th></tr></thead>
        <tbody>${r.items.map((o) => h`<tr>
          <td data-label="N° de pedido"><code>${o.orderId}</code></td><td data-label="Fecha">${fmtFechaHora(o.createdAt)}</td>
          <td data-label="Estado">${badge(ESTADOS, o.status)}</td><td data-label="Total" class="num">${fmtPrecio(o.total)}</td>
          <td><a class="btn btn--secundario" href="#/pedidos/${o.orderId}">Ver detalle</a></td></tr>`)}</tbody></table></div>`
        : vacio(status ? "No tienes pedidos con ese estado." : "Aún no tienes pedidos. ¡Arma el primero desde el menú!"));
      paginador(cont.querySelector("#pag"), r, (p) => { page = p; cargar(); });
    } catch (e) { render(tabla, h`<p class="mensaje mensaje--error">${mensajeAmigable(e)}</p>`); }
  };
  cont.querySelector("#f-estado").onchange = (e) => { status = e.target.value; page = 1; cargar(); };
  cont.querySelector("#actualizar").onclick = cargar;
  await cargar();
}

// ---------------- Detalle ----------------
export async function vistaPedidoDetalle(cont, { id }) {
  render(cont, h`<p><a href="#/pedidos">← Volver a mis pedidos</a></p><h1>Pedido ${id}</h1>${estadoCargando()}`);
  let o, pago = null;
  try {
    o = await api(`/orders/${id}`, { auth: true });
    try { pago = await api(`/payments/${id}`, { auth: true }); } catch { /* sin pago iniciado */ }
  } catch (e) { render(cont, h`<p><a href="#/pedidos">← Volver a mis pedidos</a></p><h1>Pedido ${id}</h1><p class="mensaje mensaje--error">${mensajeAmigable(e)}</p>`); return; }

  const idx = FLUJO.indexOf(o.status);
  render(cont, h`
    <p><a href="#/pedidos">← Volver a mis pedidos</a></p>
    <h1>Pedido ${o.id}</h1>
    <p>${badge(ESTADOS, o.status)} · Creado el ${fmtFechaHora(o.createdAt)}</p>

    ${o.status === "CANCELLED" ? h`<p class="aviso aviso--error"><strong>Compra anulada.</strong> Motivo: ${o.cancelReason ?? "no informado"}</p>` : h`
      <ol class="pasos" aria-label="Avance del pedido">${FLUJO.map((s, i) => h`<li class="${i < idx ? "hecho" : i === idx ? "actual" : ""}" ${i === idx ? 'aria-current="step"' : ""}>${ESTADOS[s].texto}</li>`)}</ol>`}

    <section class="panel"><h2>Productos</h2>
      <div class="tabla-wrap"><table class="tabla"><thead><tr><th>Producto</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Subtotal</th></tr></thead>
      <tbody>${o.items.map((i) => h`<tr><td>${i.name}</td><td class="num">${i.quantity}</td><td class="num">${fmtPrecio(i.unitPrice)}</td><td class="num">${fmtPrecio(i.lineTotal)}</td></tr>`)}</tbody>
      <tfoot><tr><td colspan="3">Subtotal</td><td class="num">${fmtPrecio(o.subtotal)}</td></tr><tr><td colspan="3">Despacho</td><td class="num">${fmtPrecio(o.deliveryFee)}</td></tr>
      <tr class="total"><td colspan="3">Total</td><td class="num">${fmtPrecio(o.total)}</td></tr></tfoot></table></div></section>

    <section class="panel"><h2>Entrega</h2>
      <p>${o.shipping.street} ${o.shipping.number}, ${o.shipping.commune}, ${o.shipping.city}${o.shipping.notes ? h`<br><small>${o.shipping.notes}</small>` : ""}</p>
      ${o.notes ? h`<p><strong>Indicaciones:</strong> ${o.notes}</p>` : ""}</section>

    <section class="panel"><h2>Pago</h2>
      <p>${pago ? badge(ESTADOS_PAGO, pago.status) : h`<span class="badge badge--warn">Sin pago iniciado</span>`}</p>
      <div class="acciones">
        ${o.status === "PENDING_PAYMENT" ? h`<button type="button" class="btn btn--primario" id="pagar">${pago ? "Ver datos de pago" : "Pagar ahora"}</button>` : ""}
        ${ANULABLES.includes(o.status) ? h`<button type="button" class="btn btn--peligro" id="anular">Anular compra</button>` : ""}
        <button type="button" class="btn btn--secundario" id="refrescar">Actualizar estado</button>
      </div>
      ${!ANULABLES.includes(o.status) && o.status !== "CANCELLED" ? h`<p class="nota">Este pedido ya está en preparación o en camino y no se puede anular desde la web. Comunícate con el local.</p>` : ""}
    </section>`);

  cont.querySelector("#refrescar").onclick = () => vistaPedidoDetalle(cont, { id });
  cont.querySelector("#pagar")?.addEventListener("click", (e) => ocupado(e.currentTarget, () => iniciarPago(o)));
  cont.querySelector("#anular")?.addEventListener("click", () => abrirAnulacion(o.id, o.status, () => vistaPedidoDetalle(cont, { id })));
}

// ---------------- Anulación (la usa también el administrador) ----------------
export function abrirAnulacion(orderId, estado, alAnular) {
  const conReembolso = estado !== "PENDING_PAYMENT";
  const cuerpo = abrirModal("Anular compra", h`
    <p>Vas a anular el pedido <strong>${orderId}</strong>. El pedido no se borra: queda registrado como anulado con el motivo que indiques.</p>
    ${conReembolso ? h`<p class="nota">Como el pedido ya estaba pagado, se iniciará el reembolso del pago.</p>` : ""}
    <form id="f-anular" class="form" novalidate>
      ${campoTexto({ name: "reason", etiqueta: "Motivo de la anulación", maxlength: 200, required: true, ayuda: "Entre 5 y 200 caracteres." })}
      <p class="mensaje" id="m-anular" role="alert"></p>
      <div class="acciones"><button type="submit" class="btn btn--peligro">Anular compra</button><button type="button" class="btn btn--secundario" data-cerrar>Volver</button></div>
    </form>`, { ancho: "480px" });
  const form = cuerpo.querySelector("#f-anular");
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const motivo = valores(form).reason.trim();
    const msg = cuerpo.querySelector("#m-anular");
    if (motivo.length < 5) return mensaje(msg, "Cuéntanos el motivo con al menos 5 caracteres.", true);
    await ocupado(form.querySelector("[type=submit]"), async () => {
      try {
        await api(`/orders/${orderId}/cancellation`, { method: "POST", auth: true, body: { reason: motivo } });
        toast("Compra anulada correctamente."); cerrarModal(); alAnular?.();
      } catch (e) { mensaje(msg, mensajeAmigable(e), true); }
    });
  });
}
