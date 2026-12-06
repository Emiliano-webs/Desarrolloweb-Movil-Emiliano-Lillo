// Mantenedor de productos (CU4 · RF 7 y 10): alta, edición, disponibilidad y baja lógica. Solo ADMIN (Administrador / Dueño).
import { api } from "../api.js";
import { mensajeAmigable } from "../errores.js";
import { reglas, validar } from "../validators.js";
import { CATEGORIAS, abrirModal, badge, campo, campoSelect, campoTexto, cerrarModal, confirmar, estadoCargando, etiquetaCategoria, fmtPrecio, h, mensaje, mostrarErrores, ocupado, paginador, render, toast, valores, vacio } from "../ui.js";

const ESTADO_PRODUCTO = { ACTIVO: { texto: "Activo", clase: "ok" }, BAJA: { texto: "Dado de baja", clase: "error" } };

export async function vistaAdminProductos(cont) {
  let page = 1, incluirBajas = false;
  render(cont, h`
    <h1>Productos</h1>
    <p class="nota">Administra el menú. Un producto «no disponible» deja de mostrarse a los clientes pero conserva su historial; «dar de baja» lo retira del sistema sin borrar los pedidos antiguos.</p>
    <div class="barra">
      <button type="button" class="btn btn--primario" id="nuevo">Nuevo producto</button>
      <label class="check"><input type="checkbox" id="bajas"> Mostrar productos dados de baja</label>
    </div>
    <div id="tabla">${estadoCargando()}</div><div id="pag"></div>`);

  const cargar = async () => {
    const tabla = cont.querySelector("#tabla");
    try {
      const r = await api("/admin/products", { auth: true, query: { includeDeleted: incluirBajas, page, size: 10 } });
      render(tabla, r.items.length ? h`<div class="tabla-wrap"><table class="tabla tabla--apilable"><thead><tr><th>Producto</th><th>Categoría</th><th class="num">Precio</th><th class="num">Stock</th><th>Disponible</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>${r.items.map((p) => h`<tr class="${p.deletedAt ? "fila--baja" : ""}">
          <td data-label="Producto"><div class="producto-mini"><img src="${p.imageUrl || "img/logo.png"}" alt="" onerror="this.onerror=null;this.src='img/logo.png'"><div><strong>${p.name}</strong><br><small>${p.description}</small></div></div></td>
          <td data-label="Categoría">${etiquetaCategoria(p.category)}</td><td data-label="Precio" class="num">${fmtPrecio(p.price)}</td><td data-label="Stock" class="num">${p.stock}</td>
          <td data-label="Disponible"><label class="switch"><input type="checkbox" data-disp="${p.id}" ${p.available ? "checked" : ""} ${p.deletedAt ? "disabled" : ""} aria-label="Disponible: ${p.name}"><span></span></label></td>
          <td data-label="Estado">${badge(ESTADO_PRODUCTO, p.deletedAt ? "BAJA" : "ACTIVO")}</td>
          <td class="acciones">${p.deletedAt ? "" : h`<button type="button" class="btn btn--secundario" data-editar="${p.id}">Editar</button><button type="button" class="btn btn--peligro-suave" data-baja="${p.id}" data-nombre="${p.name}">Dar de baja</button>`}</td></tr>`)}</tbody></table></div>`
        : vacio("No hay productos para mostrar."));
      paginador(cont.querySelector("#pag"), r, (p) => { page = p; cargar(); });
      tabla._items = r.items;
    } catch (e) { render(tabla, h`<p class="mensaje mensaje--error">${mensajeAmigable(e)}</p>`); }
  };

  cont.querySelector("#nuevo").onclick = () => formularioProducto(null, cargar);
  cont.querySelector("#bajas").onchange = (e) => { incluirBajas = e.target.checked; page = 1; cargar(); };
  cont.addEventListener("change", async (e) => {
    const sw = e.target.closest("[data-disp]");
    if (!sw) return;
    try {
      await api(`/admin/products/${sw.dataset.disp}/availability`, { method: "PUT", auth: true, body: { available: sw.checked } });
      toast(sw.checked ? "Producto disponible para la venta." : "Producto marcado como no disponible.");
    } catch (er) { sw.checked = !sw.checked; toast(mensajeAmigable(er), "error"); }
  });
  cont.addEventListener("click", async (e) => {
    const ed = e.target.closest("[data-editar]"), baja = e.target.closest("[data-baja]");
    if (ed) formularioProducto(cont.querySelector("#tabla")._items.find((p) => p.id === Number(ed.dataset.editar)), cargar);
    if (baja) {
      if (!(await confirmar(`¿Dar de baja «${baja.dataset.nombre}»? Dejará de estar disponible y no se podrá reactivar desde esta pantalla.`, { titulo: "Dar de baja", aceptar: "Dar de baja", peligro: true }))) return;
      try { await api(`/admin/products/${baja.dataset.baja}`, { method: "DELETE", auth: true }); toast("Producto dado de baja."); cargar(); }
      catch (er) { toast(mensajeAmigable(er), "error"); }
    }
  });
  await cargar();
}

function formularioProducto(prod, alGuardar) {
  const edita = Boolean(prod);
  const cuerpo = abrirModal(edita ? "Editar producto" : "Nuevo producto", h`
    <form id="f-prod" class="form" novalidate>
      ${campo({ name: "name", etiqueta: "Nombre", valor: prod?.name ?? "", maxlength: 100, required: true })}
      ${campoTexto({ name: "description", etiqueta: "Descripción", valor: prod?.description ?? "", maxlength: 500, required: true })}
      <div class="fila">
        ${campo({ name: "price", etiqueta: "Precio (CLP)", tipo: "number", valor: prod?.price ?? "", min: 1, max: 10000000, step: 1, required: true })}
        ${campo({ name: "stock", etiqueta: "Stock", tipo: "number", valor: prod?.stock ?? 0, min: 0, max: 100000, step: 1, required: true })}
      </div>
      ${campoSelect({ name: "category", etiqueta: "Categoría", valor: prod?.category ?? "bowls", opciones: Object.entries(CATEGORIAS) })}
      ${campo({ name: "imageUrl", etiqueta: "Imagen (opcional)", valor: prod?.imageUrl ?? "", maxlength: 300, placeholder: "img/bowl-poke.jpg", ayuda: "Ruta de una imagen del sitio (carpeta img/) o dirección web." })}
      <p class="mensaje" id="m-prod" role="alert"></p>
      <div class="acciones"><button type="submit" class="btn btn--primario">${edita ? "Guardar cambios" : "Crear producto"}</button><button type="button" class="btn btn--secundario" data-cerrar>Cancelar</button></div>
    </form>`, { ancho: "520px" });
  const form = cuerpo.querySelector("#f-prod");
  const entero = (min, max, nombre) => (x) => { const n = Number(x); return x !== "" && Number.isInteger(n) && n >= min && n <= max ? "" : `${nombre} debe ser un número entero entre ${min.toLocaleString("es-CL")} y ${max.toLocaleString("es-CL")}.`; };

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const v = valores(form);
    const errores = validar(v, {
      name: [(x) => reglas.largo(x, "El nombre", 2, 100)], description: [(x) => reglas.largo(x, "La descripción", 1, 500)],
      price: [entero(1, 10_000_000, "El precio")], stock: [entero(0, 100_000, "El stock")], imageUrl: [(x) => reglas.largo(x || " ", "La imagen", 0, 300)],
    });
    if (mostrarErrores(form, errores)) return;
    const nuevo = { name: v.name.trim(), description: v.description.trim(), price: Number(v.price), stock: Number(v.stock), category: v.category, imageUrl: v.imageUrl.trim() || null };
    let body = nuevo;
    if (edita) {
      body = Object.fromEntries(Object.entries(nuevo).filter(([k, val]) => val !== (k === "imageUrl" ? (prod.imageUrl ?? null) : prod[k])));
      if (Object.keys(body).length === 0) return mensaje(cuerpo.querySelector("#m-prod"), "No hay cambios para guardar.", true);
    }
    await ocupado(form.querySelector("[type=submit]"), async () => {
      try {
        await api(edita ? `/admin/products/${prod.id}` : "/admin/products", { method: edita ? "PUT" : "POST", auth: true, body });
        toast(edita ? "Producto actualizado." : "Producto creado."); cerrarModal(); alGuardar();
      } catch (e) { mensaje(cuerpo.querySelector("#m-prod"), mensajeAmigable(e), true); }
    });
  });
}
