// Menú y promociones (público). Los productos vienen del servicio inventory; solo se listan los disponibles.
import { api } from "../api.js";
import { carrito } from "../cart.js";
import { cargarCatalogo, getProductos } from "../catalogo.js";
import { sesion } from "../session.js";
import { mensajeAmigable } from "../errores.js";
import { etiquetaCategoria, estadoCargando, fmtFecha, fmtPrecio, h, render, toast } from "../ui.js";

export async function vistaMenu(cont, { ancla } = {}) {
  render(cont, h`
    <section class="seccion seccion--menu" id="menu">
      <h1>Menú</h1>
      <div id="filtros" class="filtros" role="group" aria-label="Filtrar por categoría"></div>
      <div id="lista-productos" class="productos">${estadoCargando("Cargando el menú…")}</div>
    </section>
    <section class="seccion seccion--promos" id="promos">
      <h2>Promociones vigentes</h2>
      <div id="lista-promos" class="promos">${estadoCargando("Cargando promociones…")}</div>
    </section>`);

  const lista = cont.querySelector("#lista-productos");
  try {
    if (getProductos().length === 0) await cargarCatalogo();
    carrito.reconciliar();
  } catch (e) {
    render(lista, h`<p class="vacio">No se pudo cargar el menú. ${mensajeAmigable(e)} <button type="button" class="btn-enlace" id="reintentar">Reintentar</button></p>`);
    lista.querySelector("#reintentar")?.addEventListener("click", () => vistaMenu(cont, { ancla }));
    return;
  }

  let categoria = "todos";
  const productos = getProductos();
  const categorias = [...new Set(productos.map((p) => p.categoria))];
  const filtros = cont.querySelector("#filtros");

  const pintarFiltros = () => render(filtros, h`
    ${["todos", ...categorias].map((c) => h`<button type="button" class="filtro ${c === categoria ? "activo" : ""}" data-categoria="${c}" aria-pressed="${c === categoria}">${c === "todos" ? "Todos" : etiquetaCategoria(c)}</button>`)}`);
  const pintarProductos = () => {
    const visibles = categoria === "todos" ? productos : productos.filter((p) => p.categoria === categoria);
    render(lista, visibles.length ? h`${visibles.map((p) => h`
      <article class="tarjeta">
        <img class="tarjeta__imagen" src="${p.imagen}" alt="${p.nombre}" loading="lazy" onerror="this.onerror=null;this.src='img/logo.png'">
        <h3>${p.nombre}</h3>
        <p>${p.descripcion}</p>
        <p class="tarjeta__precio">${fmtPrecio(p.precio)}</p>
        <button type="button" class="btn btn--primario" data-agregar="${p.id}">Agregar al carrito</button>
      </article>`)}` : h`<p class="vacio">No hay productos disponibles en esta categoría por ahora.</p>`);
  };
  pintarFiltros(); pintarProductos();

  filtros.addEventListener("click", (e) => {
    const b = e.target.closest("[data-categoria]");
    if (!b) return;
    categoria = b.dataset.categoria; pintarFiltros(); pintarProductos();
  });
  lista.addEventListener("click", (e) => {
    const b = e.target.closest("[data-agregar]");
    if (!b) return;
    if (sesion.rol && sesion.rol !== "CLIENTE") return toast("Solo los clientes pueden realizar compras.", "warn");
    carrito.agregar(Number(b.dataset.agregar));
    const p = productos.find((x) => x.id === Number(b.dataset.agregar));
    toast(`«${p?.nombre}» agregado al carrito.`, "ok", 2500);
  });

  // Promociones (no son críticas: si fallan, el menú igual funciona)
  const promosEl = cont.querySelector("#lista-promos");
  try {
    const promos = await api("/promos");
    render(promosEl, promos.length ? h`${promos.map((p) => h`
      <article class="promo">
        <span class="promo__etiqueta">${p.discountPct}% dcto.</span>
        <h3>${p.title}</h3>
        <p>${p.description}</p>
        ${p.productIds?.length ? h`<p class="nota">Aplica a: ${p.productIds.map((id) => productos.find((x) => x.id === id)?.nombre).filter(Boolean).join(", ")}</p>` : ""}
        <p class="nota">Vigente hasta el ${fmtFecha(p.validTo)}</p>
      </article>`)}` : h`<p class="vacio">No hay promociones vigentes por ahora.</p>`);
  } catch {
    render(promosEl, h`<p class="vacio">No se pudieron cargar las promociones.</p>`);
  }
  if (ancla === "promos") cont.querySelector("#promos")?.scrollIntoView({ behavior: "smooth" });
}
