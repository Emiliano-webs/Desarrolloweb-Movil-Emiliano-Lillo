// Catálogo público de productos (servicio inventory). Cada producto queda como
// { id, categoria, nombre, descripcion, precio, imagen }.
import { api } from "./api.js";

let productos = [];
export const getProductos = () => productos;
export const productoPorId = (id) => productos.find((p) => p.id === id);

export async function cargarCatalogo() {
  const items = [];
  let total = Infinity;
  for (let page = 1; items.length < total && page <= 10; page++) {
    const r = await api("/products", { query: { page, size: 50 } });
    total = r.total;
    items.push(...r.items);
    if (r.items.length === 0) break;
  }
  productos = items.map((p) => ({
    id: p.id,
    categoria: p.category,
    nombre: p.name,
    descripcion: p.description,
    precio: p.price,
    imagen: p.imageUrl || "img/logo.png",   // si el producto no trae foto se usa el logo
  }));
  return productos;
}
