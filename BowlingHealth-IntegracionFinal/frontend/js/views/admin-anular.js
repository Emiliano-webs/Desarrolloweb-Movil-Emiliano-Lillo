// Anular compra como administrador (CU7 · RF 3). El administrador busca el pedido por su número y lo anula indicando el motivo.
import { graphql } from "../api.js";
import { mensajeAmigable } from "../errores.js";
import { esIdPedido } from "../validators.js";
import { ESTADOS, ESTADOS_PAGO, badge, fmtFechaHora, fmtPrecio, h, mensaje, ocupado, render } from "../ui.js";
import { ANULABLES, abrirAnulacion } from "./pedidos.js";

const CONSULTA = `query($id: ID!){ orderDetail(id:$id){ id status createdAt subtotal deliveryFee total
  shipping{street number commune city notes} items{name quantity unitPrice lineTotal} payment{status updatedAt} } }`;

export function vistaAdminAnular(cont) {
  render(cont, h`
    <h1>Anular compra</h1>
    <p class="nota">Busca el pedido por su número (formato <code>o-20261105-000001</code>). Solo se pueden anular pedidos pendientes de pago, pagados o vendidos; el pedido queda registrado como anulado.</p>
    <form id="f-buscar" class="buscador" novalidate><label for="id" class="solo-lectores">N° de pedido</label>
      <input id="id" placeholder="o-20261105-000001" maxlength="20" autocomplete="off" required><button class="btn btn--primario" type="submit">Buscar pedido</button></form>
    <p class="mensaje" id="m" role="alert"></p><div id="res"></div>`);

  const msg = cont.querySelector("#m"), res = cont.querySelector("#res");
  const buscar = async (id) => {
    render(res, "");
    try {
      const datos = await graphql(CONSULTA, { id });
      const o = datos.orderDetail;
      // Si Payments no respondió, el pago es desconocido: no se presenta como "sin pago iniciado" (INC04)
      const pagoNoDisponible = (datos.avisos ?? []).includes("orderDetail.payment");
      render(res, h`<section class="panel"><h2>Pedido ${o.id}</h2>
        <p>${badge(ESTADOS, o.status)} · Creado el ${fmtFechaHora(o.createdAt)} · Pago: ${pagoNoDisponible ? "no disponible (Payments no responde)" : o.payment ? badge(ESTADOS_PAGO, o.payment.status) : "sin pago iniciado"}</p>
        ${pagoNoDisponible ? h`<p class="nota">No se pudo confirmar el estado del pago. Vuelve a buscar el pedido en unos minutos antes de anularlo.</p>` : ""}
        <ul class="resumen">${o.items.map((i) => h`<li><span>${i.quantity} × ${i.name}</span><strong>${fmtPrecio(i.lineTotal)}</strong></li>`)}
          <li><span>Despacho</span><strong>${fmtPrecio(o.deliveryFee)}</strong></li><li class="resumen__total"><span>Total</span><strong>${fmtPrecio(o.total)}</strong></li></ul>
        <p>Entrega: ${o.shipping.street} ${o.shipping.number}, ${o.shipping.commune}, ${o.shipping.city}</p>
        ${ANULABLES.includes(o.status) ? h`<button type="button" class="btn btn--peligro" id="anular"${pagoNoDisponible ? " disabled" : ""}>Anular compra</button>`
          : h`<p class="nota">Este pedido está en estado «${ESTADOS[o.status].texto}» y no se puede anular.</p>`}</section>`);
      res.querySelector("#anular")?.addEventListener("click", () => abrirAnulacion(o.id, o.status, () => buscar(o.id)));
    } catch (e) { mensaje(msg, mensajeAmigable(e), true); }
  };
  cont.querySelector("#f-buscar").addEventListener("submit", (e) => {
    e.preventDefault();
    const id = cont.querySelector("#id").value.trim();
    mensaje(msg, "");
    if (!esIdPedido(id)) return mensaje(msg, "El número de pedido no tiene el formato correcto (ej. o-20261105-000001).", true);
    ocupado(e.submitter, () => buscar(id));
  });
}
