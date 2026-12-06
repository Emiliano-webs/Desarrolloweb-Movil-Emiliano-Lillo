// Carrito de compras. Guarda solo { id, cantidad }; los precios reales los calcula el backend al crear el pedido.
import { getProductos } from "./catalogo.js";

const CLAVE = "carrito";
const MAX_POR_PRODUCTO = 99;
let items = [];
const oyentes = new Set();

function leer() {
  try { return (JSON.parse(localStorage.getItem(CLAVE)) || []).filter((i) => Number.isInteger(i.id) && i.cantidad > 0); } catch { return []; }
}
function cambio() {
  try { localStorage.setItem(CLAVE, JSON.stringify(items)); } catch { /* sin almacenamiento */ }
  oyentes.forEach((fn) => fn());
}

export const carrito = {
  get items() { return items; },
  get cantidad() { return items.reduce((s, i) => s + i.cantidad, 0); },
  get subtotal() {
    return items.reduce((s, i) => s + (getProductos().find((p) => p.id === i.id)?.precio ?? 0) * i.cantidad, 0);
  },
  alCambiar(fn) { oyentes.add(fn); },
  cargar() { items = leer(); },
  // Descarta lo que ya no existe en el menú (debe llamarse después de cargar el catálogo)
  reconciliar() {
    const ids = new Set(getProductos().map((p) => p.id));
    const antes = items.length;
    items = items.filter((i) => ids.has(i.id));
    cambio();
    return antes - items.length;
  },
  agregar(id) {
    const it = items.find((i) => i.id === id);
    if (it) it.cantidad = Math.min(MAX_POR_PRODUCTO, it.cantidad + 1);
    else items.push({ id, cantidad: 1 });
    cambio();
  },
  cambiar(id, delta) {
    const it = items.find((i) => i.id === id);
    if (!it) return;
    it.cantidad = Math.min(MAX_POR_PRODUCTO, it.cantidad + delta);
    items = items.filter((i) => i.cantidad > 0);
    cambio();
  },
  quitar(id) { items = items.filter((i) => i.id !== id); cambio(); },
  vaciar() { items = []; cambio(); },
};
