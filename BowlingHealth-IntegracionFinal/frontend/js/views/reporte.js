// Reporte de ventas por período (CU8 · RF 9): para el Administrador / Dueño.
import { api } from "../api.js";
import { mensajeAmigable } from "../errores.js";
import { descargar, estadoCargando, fmtFecha, fmtPrecio, h, imprimir, mensaje, ocupado, render } from "../ui.js";

const iso = (d) => { const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const hoy = () => new Date();
const restarDias = (n) => { const d = hoy(); d.setDate(d.getDate() - n); return d; };

export function vistaReporte(cont) {
  render(cont, h`
    <h1>Reporte de ventas</h1>
    <form id="f-rep" class="barra" novalidate>
      <div class="campo"><label for="desde">Desde</label><input id="desde" type="date" value="${iso(restarDias(29))}" required></div>
      <div class="campo"><label for="hasta">Hasta</label><input id="hasta" type="date" value="${iso(hoy())}" required></div>
      <button type="submit" class="btn btn--primario">Consultar</button>
      <div class="filtros" role="group" aria-label="Períodos rápidos">
        <button type="button" class="filtro" data-dias="0">Hoy</button><button type="button" class="filtro" data-dias="6">7 días</button><button type="button" class="filtro" data-dias="29">30 días</button>
      </div>
    </form>
    <p class="mensaje" id="m" role="alert"></p><div id="res"></div>`);

  const f = cont.querySelector("#f-rep"), msg = cont.querySelector("#m"), res = cont.querySelector("#res");

  async function consultar() {
    mensaje(msg, "");
    const d = f.querySelector("#desde").value, hh = f.querySelector("#hasta").value;
    if (!d || !hh) return mensaje(msg, "Selecciona las dos fechas del período.", true);
    const desde = new Date(d + "T00:00:00"), hasta = new Date(hh + "T23:59:59.999");
    if (desde > hasta) return mensaje(msg, "La fecha «Desde» no puede ser posterior a «Hasta».", true);
    if ((hasta - desde) / 86400000 > 366) return mensaje(msg, "El período no puede superar 366 días.", true);
    render(res, estadoCargando("Generando reporte…"));
    try {
      const r = await api("/reports/sales", { auth: true, query: { desde: desde.toISOString(), hasta: hasta.toISOString() } });
      pintar(r, d, hh);
    } catch (e) { render(res, ""); mensaje(msg, mensajeAmigable(e), true); }
  }

  function pintar(r, d, hh) {
    const max = Math.max(1, ...r.byDay.map((x) => x.amount));
    const promedio = r.totalSales ? Math.round(r.totalAmount / r.totalSales) : 0;
    const resumen = h`<div class="kpis"><div class="kpi"><span>Ventas realizadas</span><strong>${r.totalSales}</strong></div><div class="kpi"><span>Monto total</span><strong>${fmtPrecio(r.totalAmount)}</strong></div><div class="kpi"><span>Venta promedio</span><strong>${fmtPrecio(promedio)}</strong></div></div>`;
    const tabla = h`<div class="tabla-wrap"><table class="tabla"><thead><tr><th>Fecha</th><th class="num">Ventas</th><th class="num">Monto</th></tr></thead>
      <tbody>${r.byDay.map((x) => h`<tr><td>${fmtFecha(x.date + "T12:00:00")}</td><td class="num">${x.sales}</td><td class="num">${fmtPrecio(x.amount)}</td></tr>`)}</tbody>
      <tfoot><tr class="total"><td>Total</td><td class="num">${r.totalSales}</td><td class="num">${fmtPrecio(r.totalAmount)}</td></tr></tfoot></table></div>`;
    render(res, r.byDay.length ? h`<p class="nota">Período: ${fmtFecha(d + "T12:00:00")} al ${fmtFecha(hh + "T12:00:00")}</p>${resumen}
      <figure class="grafico" aria-label="Monto vendido por día">${r.byDay.map((x) => h`<div class="barra-dia" title="${x.date}: ${fmtPrecio(x.amount)} (${x.sales} ventas)" style="--alto:${Math.max(3, Math.round((x.amount / max) * 100))}%"></div>`)}</figure>
      ${tabla}<div class="acciones"><button type="button" class="btn btn--secundario" id="csv">Descargar CSV</button><button type="button" class="btn btn--secundario" id="imp">Imprimir</button></div>`
      : h`<p class="vacio">No hubo ventas en el período seleccionado.</p>`);
    res.querySelector("#csv")?.addEventListener("click", () => descargar(`ventas_${d}_a_${hh}.csv`, ["Fecha;Ventas;Monto", ...r.byDay.map((x) => `${x.date};${x.sales};${x.amount}`), `Total;${r.totalSales};${r.totalAmount}`].join("\r\n")));
    res.querySelector("#imp")?.addEventListener("click", () => imprimir(h`<h2>Reporte de ventas</h2><p>${fmtFecha(d + "T12:00:00")} al ${fmtFecha(hh + "T12:00:00")}</p>${resumen}${tabla}`));
  }

  f.addEventListener("submit", (e) => { e.preventDefault(); ocupado(e.submitter, consultar); });
  f.querySelectorAll("[data-dias]").forEach((b) => b.addEventListener("click", () => {
    f.querySelector("#desde").value = iso(restarDias(Number(b.dataset.dias))); f.querySelector("#hasta").value = iso(hoy()); consultar();
  }));
  consultar();
}
