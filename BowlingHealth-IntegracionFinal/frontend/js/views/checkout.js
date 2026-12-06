// Carrito, confirmación del pedido (CU5 Genera Pedido, RF 1) e inicio del pago con la plataforma externa.
import { api, getUltimoCid } from "../api.js";
import { sesion } from "../session.js";
import { carrito } from "../cart.js";
import { getProductos } from "../catalogo.js";
import { mensajeAmigable } from "../errores.js";
import { reglas, validar } from "../validators.js";
import { abrirLogin } from "./auth.js";
import { ESTADOS_PAGO, abrirModal, badge, campo, campoTexto, cerrarModal, fmtPrecio, h, mensaje, mostrarErrores, ocupado, render, toast, valores } from "../ui.js";

// Clave de idempotencia del intento de compra en curso (se conserva entre reintentos tras un fallo incierto)
let claveIntento = null;

const dlgCarrito = () => document.querySelector("#dlg-carrito");

// ---------------- Carrito (panel lateral) ----------------
export function dibujarCarrito() {
  const cont = document.querySelector("#items-carrito");
  const prods = getProductos();
  if (carrito.items.length === 0) {
    render(cont, h`<p class="vacio">Tu carrito está vacío. Agrega un plato del menú.</p>`);
  } else {
    render(cont, h`${carrito.items.map((it) => {
      const p = prods.find((x) => x.id === it.id);
      if (!p) return "";
      return h`<div class="item">
        <strong>${p.nombre}</strong>
        <span>${fmtPrecio(p.precio * it.cantidad)}</span>
        <div class="item__controles">
          <button type="button" data-restar="${it.id}" aria-label="Quitar uno de ${p.nombre}">−</button>
          <span aria-label="Cantidad">${it.cantidad}</span>
          <button type="button" data-sumar="${it.id}" aria-label="Agregar uno de ${p.nombre}">+</button>
          <button type="button" class="btn-enlace" data-quitar="${it.id}">Quitar</button>
        </div>
      </div>`;
    })}`);
  }
  document.querySelector("#total-carrito").textContent = fmtPrecio(carrito.subtotal);
  document.querySelector("#contador-carrito").textContent = carrito.cantidad;
  document.querySelector("#btn-vaciar").disabled = carrito.items.length === 0;
  document.querySelector("#btn-pagar").disabled = carrito.items.length === 0;
}

export function iniciarCarrito() {
  carrito.alCambiar(dibujarCarrito);
  const cont = document.querySelector("#items-carrito");
  cont.addEventListener("click", (e) => {
    const s = e.target.closest("[data-sumar]"), r = e.target.closest("[data-restar]"), q = e.target.closest("[data-quitar]");
    if (s) carrito.cambiar(Number(s.dataset.sumar), 1);
    if (r) carrito.cambiar(Number(r.dataset.restar), -1);
    if (q) carrito.quitar(Number(q.dataset.quitar));
  });
  document.querySelector("#btn-vaciar").addEventListener("click", () => carrito.vaciar());
  document.querySelector("#btn-carrito").addEventListener("click", () => dlgCarrito().showModal());
  document.querySelector("#btn-pagar").addEventListener("click", continuarCompra);
  dibujarCarrito();
}

function continuarCompra() {
  if (carrito.items.length === 0) return;
  dlgCarrito().close();
  if (!sesion.access) {
    abrirLogin({ aviso: "Inicia sesión o crea tu cuenta para continuar con tu compra.", alExito: (rol) => { if (rol === "CLIENTE") abrirCheckout(); else toast("Esta tienda es solo para clientes.", "warn"); } });
    return;
  }
  if (sesion.rol !== "CLIENTE") { toast("Solo los clientes pueden realizar compras.", "warn"); return; }
  abrirCheckout();
}

// ---------------- Confirmación del pedido ----------------
async function abrirCheckout() {
  const cuerpo = abrirModal("Confirmar pedido", h`<p class="vacio" role="status">Cargando tus direcciones…</p>`, { ancho: "560px" });
  let direcciones = [];
  try { direcciones = await api("/clients/me/addresses", { auth: true }); }
  catch (e) { render(cuerpo, h`<p class="mensaje mensaje--error">${mensajeAmigable(e)}</p>`); return; }
  dibujarCheckout(cuerpo, direcciones);
}

const formDireccion = h`
  <div id="bloque-nueva" class="bloque">
    ${campo({ name: "alias", etiqueta: "Nombre de la dirección", placeholder: "Casa", maxlength: 40 })}
    <div class="fila">
      ${campo({ name: "street", etiqueta: "Calle", maxlength: 100 })}
      ${campo({ name: "number", etiqueta: "Número", maxlength: 10 })}
    </div>
    <div class="fila">
      ${campo({ name: "commune", etiqueta: "Comuna", maxlength: 60 })}
      ${campo({ name: "city", etiqueta: "Ciudad", maxlength: 60 })}
    </div>
    ${campo({ name: "addrNotes", etiqueta: "Indicaciones de la dirección (opcional)", maxlength: 200 })}
  </div>`;

function dibujarCheckout(cuerpo, direcciones) {
  const prods = getProductos();
  const lineas = carrito.items.map((it) => ({ it, p: prods.find((x) => x.id === it.id) })).filter((l) => l.p);
  const cobertura = window.APP_CONFIG?.negocio?.coberturaKm;
  const sinDirecciones = direcciones.length === 0;

  render(cuerpo, h`
    <form id="f-checkout" class="form" novalidate>
      <h3 class="subtitulo">Tu pedido</h3>
      <ul class="resumen">
        ${lineas.map(({ it, p }) => h`<li><span>${it.cantidad} × ${p.nombre}</span><strong>${fmtPrecio(p.precio * it.cantidad)}</strong></li>`)}
        <li class="resumen__total"><span>Subtotal</span><strong>${fmtPrecio(carrito.subtotal)}</strong></li>
      </ul>
      <p class="nota">El costo de despacho se calcula al confirmar${cobertura ? `. Despachamos dentro de ${cobertura} km a la redonda del local` : ""}.</p>

      <h3 class="subtitulo">Dirección de entrega</h3>
      ${direcciones.length ? h`<div class="opciones" role="radiogroup" aria-label="Dirección de entrega">
        ${direcciones.map((d, i) => h`<label class="opcion"><input type="radio" name="addressId" value="${d.id}" ${i === 0 ? "checked" : ""}>
          <span><strong>${d.alias}</strong><br>${d.street} ${d.number}, ${d.commune}, ${d.city}${d.notes ? h`<br><small>${d.notes}</small>` : ""}</span></label>`)}
        <label class="opcion"><input type="radio" name="addressId" value="nueva"><span><strong>Usar otra dirección</strong></span></label>
      </div>` : h`<p class="nota">Aún no tienes direcciones guardadas. Agrega la dirección donde recibirás tu pedido.</p>`}
      <div id="nueva-dir" ${sinDirecciones ? "" : "hidden"}>${formDireccion}</div>

      ${campoTexto({ name: "notes", etiqueta: "Indicaciones para el pedido (opcional)", maxlength: 200, placeholder: "Ej.: sin cebollín, tocar el timbre dos veces" })}

      <p class="mensaje" id="m-checkout" role="alert"></p>
      <div class="acciones">
        <button type="submit" class="btn btn--primario" id="btn-confirmar">Confirmar pedido</button>
        <button type="button" class="btn btn--secundario" data-cerrar>Seguir comprando</button>
      </div>
    </form>`);

  const form = cuerpo.querySelector("#f-checkout");
  const msg = cuerpo.querySelector("#m-checkout");
  const nueva = cuerpo.querySelector("#nueva-dir");
  form.querySelectorAll("[name=addressId]").forEach((r) => r.addEventListener("change", () => { nueva.hidden = form.elements.addressId.value !== "nueva"; }));

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    mensaje(msg, "");
    const v = valores(form);
    const usaNueva = sinDirecciones || v.addressId === "nueva";
    if (usaNueva) {
      const errores = validar(v, {
        alias: [(x) => reglas.largo(x, "El nombre de la dirección", 1, 40)],
        street: [(x) => reglas.largo(x, "La calle", 2, 100)],
        number: [(x) => reglas.largo(x, "El número", 1, 10)],
        commune: [(x) => reglas.largo(x, "La comuna", 2, 60)],
        city: [(x) => reglas.largo(x, "La ciudad", 2, 60)],
      });
      if (mostrarErrores(form, errores)) return;
    }

    await ocupado(form.querySelector("#btn-confirmar"), async () => {
      let addressId = v.addressId;
      try {
        if (usaNueva) {
          const body = { alias: v.alias.trim(), street: v.street.trim(), number: v.number.trim(), commune: v.commune.trim(), city: v.city.trim() };
          if (v.addrNotes?.trim()) body.notes = v.addrNotes.trim();   // el backend rechaza textos vacíos en este campo
          addressId = (await api("/clients/me/addresses", { method: "POST", auth: true, body })).id;
        }
        const body = { addressId, items: carrito.items.map((i) => ({ productId: i.id, quantity: i.cantidad })) };
        if (v.notes?.trim()) body.notes = v.notes.trim();
        // Solo se envían ids y cantidades: el backend busca los precios reales, suma el despacho y calcula el total.
        // Idempotency-Key: si la respuesta se pierde (red o error 5xx) y el cliente reintenta, el backend devuelve el MISMO pedido
        claveIntento ??= crypto.randomUUID();
        const pedido = await api("/orders", { method: "POST", auth: true, body, headers: { "Idempotency-Key": claveIntento } });
        claveIntento = null;   // el pedido ya existe: el siguiente pedido usará otra clave
        const refPedido = getUltimoCid();   // x-correlation-id de la llamada que creó el pedido
        carrito.vaciar();                   // el pedido ya existe: el carrito se vacía aunque el pago falle después
        await iniciarPago(pedido, refPedido);
      } catch (e) {
        const incierto = e.status === 0 || e.status >= 500;
        if (!incierto || e.code === "IDEMPOTENCY_KEY_REUSED") claveIntento = null;   // error definitivo: el próximo intento es una solicitud nueva
        mensaje(msg, mensajeAmigable(e) + (incierto ? " Antes de reintentar revisa «Mis pedidos»: es posible que el pedido sí se haya creado." : ""), true);
      }
    });
  });
}

// ---------------- Pago ----------------
// Inicia el pago del pedido (el monto lo toma el backend del pedido) y muestra el panel de pago.
export async function iniciarPago(pedido, ref) {
  let pago = null, errorPago = null;
  try { pago = await api("/payments", { method: "POST", auth: true, body: { orderId: pedido.id } }); }
  catch (e) { errorPago = mensajeAmigable(e); }
  mostrarPago(pedido, pago, errorPago, ref ?? getUltimoCid());
}

const urlSegura = (u) => (/^https?:\/\//i.test(u ?? "") ? u : null);

export function mostrarPago(pedido, pago, errorPago, ref) {
  const cuerpo = abrirModal("Pago del pedido", h`
    <div class="exito"><span aria-hidden="true">✔</span> <strong>Pedido ${pedido.id}</strong> registrado.</div>
    <ul class="resumen">
      ${pedido.subtotal !== undefined ? h`<li><span>Subtotal</span><strong>${fmtPrecio(pedido.subtotal)}</strong></li>
      <li><span>Despacho</span><strong>${fmtPrecio(pedido.deliveryFee)}</strong></li>` : ""}
      <li class="resumen__total"><span>Total a pagar</span><strong>${fmtPrecio(pedido.total)}</strong></li>
    </ul>
    ${pago ? h`
      <p>Estado del pago: <span id="estado-pago">${badge(ESTADOS_PAGO, pago.status)}</span></p>
      <p class="nota">Pagas en la plataforma externa de pagos. Tu pedido se prepara apenas se confirme el pago.</p>
      <div class="acciones">
        ${urlSegura(pago.checkoutUrl) ? h`<a class="btn btn--primario" href="${pago.checkoutUrl}" target="_blank" rel="noopener noreferrer">Ir a pagar</a>` : ""}
        <button type="button" class="btn btn--secundario" id="btn-verificar-pago">Ya pagué: verificar estado</button>
      </div>
      <p class="mensaje" id="m-pago" role="status"></p>
      <p class="nota">Código de pago: <code>${pago.paymentId}</code></p>`
    : h`<p class="mensaje mensaje--error">Tu pedido quedó creado, pero no se pudo iniciar el pago: ${errorPago}</p>
      <div class="acciones"><button type="button" class="btn btn--primario" id="btn-reintentar-pago">Reintentar pago</button></div>`}
    <p class="nota">Ref. de operación: <code>${ref}</code></p>
    <div class="acciones acciones--fin"><a class="btn btn--secundario" href="#/pedidos/${pedido.id}" data-cerrar>Ver mi pedido</a></div>
  `, { ancho: "520px" });

  cuerpo.querySelector("#btn-reintentar-pago")?.addEventListener("click", (e) => ocupado(e.currentTarget, () => iniciarPago(pedido, ref)));
  cuerpo.querySelector("#btn-verificar-pago")?.addEventListener("click", (e) => ocupado(e.currentTarget, async () => {
    const msg = cuerpo.querySelector("#m-pago");
    try {
      const est = await api(`/payments/${pedido.id}`, { auth: true });
      render(cuerpo.querySelector("#estado-pago"), badge(ESTADOS_PAGO, est.status));
      mensaje(msg, est.status === "APPROVED" ? "¡Pago confirmado! Tu pedido pasará a preparación." : est.status === "PENDING" ? "Aún no recibimos la confirmación del pago. Inténtalo en unos segundos." : "El pago no pudo completarse. Puedes anular el pedido o comunicarte con el local.", est.status !== "APPROVED" && est.status !== "PENDING");
    } catch (er) { mensaje(msg, mensajeAmigable(er), true); }
  }));
}
