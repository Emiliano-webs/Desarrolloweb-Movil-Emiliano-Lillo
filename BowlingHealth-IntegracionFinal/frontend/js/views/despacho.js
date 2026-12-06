// Despacho (CU9 Obtener orden de despacho · RF 13): cola en orden de llegada, impresión para cocina y cambio de estado.
import { api } from "../api.js";
import { mensajeAmigable } from "../errores.js";
import { ESTADOS, badge, confirmar, estadoCargando, fmtFechaHora, h, imprimir, ocupado, render, toast, vacio } from "../ui.js";

// Máquina de estados del servidor: sin retrocesos ni saltos
const SIGUIENTE = {
  SOLD: ["IN_PREPARATION", "Iniciar preparación"],
  IN_PREPARATION: ["READY", "Marcar como listo"],
  READY: ["OUT_FOR_DELIVERY", "Salir a reparto"],
  OUT_FOR_DELIVERY: ["DELIVERED", "Confirmar entrega"],
};
const FILTROS = [["", "Todos"], ["SOLD", "Por preparar"], ["IN_PREPARATION", "En preparación"], ["READY", "Listos"], ["OUT_FOR_DELIVERY", "En reparto"]];

export async function vistaDespacho(cont) {
  let status = "";
  render(cont, h`
    <h1>Cola de despacho</h1>
    <p class="nota">Los pedidos aparecen en el orden en que llegaron. Imprime la orden para entregarla a cocina y avanza el estado a medida que se prepara. La lista se actualiza cada 20 segundos.</p>
    <div class="barra">
      <div class="filtros" role="group" aria-label="Filtrar por estado" id="filtros"></div>
      <button type="button" class="btn btn--secundario" id="actualizar">Actualizar</button>
    </div>
    <div id="tabla">${estadoCargando()}</div>`);

  const pintarFiltros = () => render(cont.querySelector("#filtros"), h`${FILTROS.map(([v, t]) => h`<button type="button" class="filtro ${v === status ? "activo" : ""}" data-estado="${v}" aria-pressed="${v === status}">${t}</button>`)}`);

  const cargar = async () => {
    const tabla = cont.querySelector("#tabla");
    if (!tabla || !cont.isConnected) return;
    try {
      const filas = await api("/dispatch/orders", { auth: true, query: { status } });
      render(tabla, filas.length ? h`<div class="tabla-wrap"><table class="tabla tabla--apilable"><thead><tr><th>#</th><th>Pedido</th><th>Llegó</th><th class="num">Ítems</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>${filas.map((o, i) => h`<tr><td data-label="#">${i + 1}</td><td data-label="Pedido"><code>${o.orderId}</code></td><td data-label="Llegó">${fmtFechaHora(o.createdAt)}</td><td data-label="Ítems" class="num">${o.itemsCount}</td>
          <td data-label="Estado">${badge(ESTADOS, o.status)}</td>
          <td class="acciones"><button type="button" class="btn btn--secundario" data-imprimir="${o.orderId}">Imprimir orden</button>
          ${SIGUIENTE[o.status] ? h`<button type="button" class="btn btn--primario" data-avanzar="${o.orderId}" data-a="${SIGUIENTE[o.status][0]}" data-texto="${SIGUIENTE[o.status][1]}">${SIGUIENTE[o.status][1]}</button>` : ""}</td></tr>`)}</tbody></table></div>`
        : vacio("No hay pedidos en la cola de despacho."));
    } catch (e) { render(tabla, h`<p class="mensaje mensaje--error">${mensajeAmigable(e)}</p>`); }
  };

  cont.addEventListener("click", async (e) => {
    const f = e.target.closest("[data-estado]"), imp = e.target.closest("[data-imprimir]"), av = e.target.closest("[data-avanzar]");
    if (f) { status = f.dataset.estado; pintarFiltros(); cargar(); }
    if (imp) await ocupado(imp, () => imprimirOrden(imp.dataset.imprimir));
    if (av) {
      const { avanzar: id, a, texto } = av.dataset;
      if (!(await confirmar(`${texto}: pedido ${id}. El estado no se puede retroceder.`, { titulo: "Cambiar estado", aceptar: texto }))) return;
      await ocupado(av, async () => {
        try { await api(`/dispatch/orders/${id}/status`, { method: "PUT", auth: true, body: { status: a } }); toast(`Pedido ${id}: ${ESTADOS[a].texto}.`); }
        catch (er) { toast(mensajeAmigable(er), "error", 8000); }
        cargar();
      });
    }
  });
  cont.querySelector("#actualizar").onclick = cargar;
  pintarFiltros();
  await cargar();
  const t = setInterval(cargar, 20000);
  return () => clearInterval(t);
}

// La orden impresa solo lleva lo necesario para preparar y entregar (sin RUN ni montos)
async function imprimirOrden(id) {
  try {
    const o = await api(`/dispatch/orders/${id}/print`, { auth: true });
    imprimir(h`<article class="ticket">
      <h2>ORDEN DE DESPACHO</h2><p class="ticket__id">${o.orderId}</p><p>Recibida: ${fmtFechaHora(o.createdAt)}</p><hr>
      <h3>Preparar</h3><ul>${o.items.map((i) => h`<li><strong>${i.quantity} ×</strong> ${i.name}</li>`)}</ul>
      ${o.notes ? h`<p><strong>Indicaciones:</strong> ${o.notes}</p>` : ""}<hr>
      <h3>Entregar en</h3><p>${o.shipping.street} ${o.shipping.number}<br>${o.shipping.commune}, ${o.shipping.city}</p>${o.shipping.notes ? h`<p>${o.shipping.notes}</p>` : ""}
    </article>`);
  } catch (e) { toast(mensajeAmigable(e), "error", 8000); }
}
