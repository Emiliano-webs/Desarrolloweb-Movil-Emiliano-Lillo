// Caja virtual (CU6 Realizar venta · RF 4 y 8): el cajero vende los pedidos ya pagados y emite la boleta.
import { api } from "../api.js";
import { mensajeAmigable } from "../errores.js";
import { abrirModal, confirmar, estadoCargando, fmtFechaHora, fmtPrecio, h, imprimir, ocupado, paginador, render, toast, vacio } from "../ui.js";

const CLAVE_HISTORIAL = "ventasCaja";
const leerHistorial = () => { try { return JSON.parse(localStorage.getItem(CLAVE_HISTORIAL)) || []; } catch { return []; } };
const guardarVenta = (v) => { try { localStorage.setItem(CLAVE_HISTORIAL, JSON.stringify([v, ...leerHistorial().filter((x) => x.saleId !== v.saleId)].slice(0, 30))); } catch { /* sin almacenamiento */ } };

export async function vistaCaja(cont) {
  let page = 1;
  render(cont, h`
    <h1>Caja virtual</h1>
    <section class="panel">
      <div class="panel__cabecera"><h2>Pedidos pagados pendientes de venta</h2><button type="button" class="btn btn--secundario" id="actualizar">Actualizar</button></div>
      <p class="nota">La lista se actualiza sola cada 30 segundos. Solo aparecen pedidos con el pago confirmado.</p>
      <div id="tabla">${estadoCargando()}</div><div id="pag"></div>
    </section>
    <section class="panel"><h2>Boletas emitidas desde este equipo</h2><div id="historial"></div></section>`);

  const pintarHistorial = () => {
    const hist = leerHistorial();
    render(cont.querySelector("#historial"), hist.length ? h`<div class="tabla-wrap"><table class="tabla tabla--apilable"><thead><tr><th>Boleta</th><th>Pedido</th><th>Emitida</th><th class="num">Total</th><th></th></tr></thead>
      <tbody>${hist.map((v) => h`<tr><td data-label="Boleta"><strong>${v.receiptNumber}</strong></td><td data-label="Pedido"><code>${v.orderId}</code></td><td data-label="Emitida">${fmtFechaHora(v.issuedAt)}</td><td data-label="Total" class="num">${fmtPrecio(v.total)}</td>
      <td><button type="button" class="btn btn--secundario" data-boleta="${v.saleId}">Ver boleta</button></td></tr>`)}</tbody></table></div>` : vacio("Todavía no has emitido boletas en este equipo."));
  };

  const cargar = async () => {
    const tabla = cont.querySelector("#tabla");
    if (!tabla || !cont.isConnected) return;
    try {
      const r = await api("/cashier/orders", { auth: true, query: { page, size: 10 } });
      render(tabla, r.items.length ? h`<div class="tabla-wrap"><table class="tabla tabla--apilable"><thead><tr><th>Pedido</th><th>Cliente</th><th>Pagado</th><th class="num">Total</th><th></th></tr></thead>
        <tbody>${r.items.map((o) => h`<tr><td data-label="Pedido"><code>${o.orderId}</code></td><td data-label="Cliente">${o.customerName ?? "—"}</td><td data-label="Pagado">${fmtFechaHora(o.paidAt)}</td><td data-label="Total" class="num">${fmtPrecio(o.total)}</td>
        <td><button type="button" class="btn btn--primario" data-vender="${o.orderId}" data-total="${o.total}">Realizar venta</button></td></tr>`)}</tbody></table></div>`
        : vacio("No hay pedidos pagados esperando venta."));
      paginador(cont.querySelector("#pag"), r, (p) => { page = p; cargar(); });
    } catch (e) { render(tabla, h`<p class="mensaje mensaje--error">${mensajeAmigable(e)}</p>`); }
  };

  cont.addEventListener("click", async (e) => {
    const vender = e.target.closest("[data-vender]");
    const ver = e.target.closest("[data-boleta]");
    if (ver) return verBoleta(ver.dataset.boleta);
    if (!vender) return;
    const { vender: orderId, total } = vender.dataset;
    if (!(await confirmar(`¿Registrar la venta del pedido ${orderId} por ${fmtPrecio(total)} y emitir la boleta?`, { titulo: "Realizar venta", aceptar: "Realizar venta" }))) return;
    await ocupado(vender, async () => {
      try {
        const venta = await api("/sales", { method: "POST", auth: true, body: { orderId } });   // el monto lo decide el servidor
        guardarVenta(venta);
        toast(`Venta registrada. Boleta ${venta.receiptNumber}.`);
        pintarHistorial(); cargar();
        verBoleta(venta.saleId);
      } catch (er) { toast(mensajeAmigable(er), "error", 8000); cargar(); }
    });
  });
  cont.querySelector("#actualizar").onclick = cargar;
  pintarHistorial();
  await cargar();
  const t = setInterval(cargar, 30000);
  return () => clearInterval(t);
}

// ---------------- Boleta ----------------
const boletaHtml = (b, negocio) => h`
  <article class="boleta">
    <header><h3>${negocio?.nombre ?? "Bowling Health"}</h3><p>${negocio?.direccion ?? ""}${negocio?.comuna ? ", " + negocio.comuna : ""}</p>
    <p><strong>BOLETA ${b.receiptNumber}</strong></p><p>${fmtFechaHora(b.issuedAt)} · Pedido ${b.orderId}</p>
    ${b.customer ? h`<p>Cliente: ${b.customer.name} (RUN ${b.customer.runMasked})</p>` : ""}</header>
    <table><thead><tr><th>Detalle</th><th class="num">Cant.</th><th class="num">P. unit.</th><th class="num">Total</th></tr></thead>
    <tbody>${b.items.map((i) => h`<tr><td>${i.name}</td><td class="num">${i.quantity}</td><td class="num">${fmtPrecio(i.unitPrice)}</td><td class="num">${fmtPrecio(i.lineTotal)}</td></tr>`)}</tbody>
    <tfoot><tr><td colspan="3">Subtotal</td><td class="num">${fmtPrecio(b.subtotal)}</td></tr><tr><td colspan="3">Despacho</td><td class="num">${fmtPrecio(b.deliveryFee)}</td></tr>
    <tr class="total"><td colspan="3">TOTAL</td><td class="num">${fmtPrecio(b.total)}</td></tr></tfoot></table>
    <p class="nota">Gracias por tu compra.</p>
  </article>`;

export async function verBoleta(saleId) {
  try {
    const b = await api(`/sales/${saleId}/receipt`, { auth: true });
    const cuerpo = abrirModal(`Boleta ${b.receiptNumber}`, h`${boletaHtml(b, window.APP_CONFIG?.negocio)}
      <div class="acciones acciones--fin"><button type="button" class="btn btn--primario" id="imprimir-boleta">Imprimir boleta</button><button type="button" class="btn btn--secundario" data-cerrar>Cerrar</button></div>`, { ancho: "560px" });
    cuerpo.querySelector("#imprimir-boleta").onclick = () => imprimir(boletaHtml(b, window.APP_CONFIG?.negocio));
  } catch (e) { toast(mensajeAmigable(e), "error"); }
}
