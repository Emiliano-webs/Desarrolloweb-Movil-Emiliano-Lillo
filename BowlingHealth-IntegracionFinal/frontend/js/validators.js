// Validaciones del lado del navegador (mejoran la experiencia; el backend vuelve a validar todo).

// Devuelve "12345678-5" si el RUN es válido (módulo 11) o null. Misma regla que el backend.
export function normalizarRun(entrada) {
  const limpio = String(entrada ?? "").replace(/[.\s-]/g, "").toUpperCase();
  if (!/^\d{7,8}[\dK]$/.test(limpio)) return null;
  const cuerpo = limpio.slice(0, -1);
  const dv = limpio.slice(-1);
  let suma = 0, mul = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) { suma += Number(cuerpo[i]) * mul; mul = mul === 7 ? 2 : mul + 1; }
  const r = 11 - (suma % 11);
  const esperado = r === 11 ? "0" : r === 10 ? "K" : String(r);
  return dv === esperado ? `${cuerpo}-${dv}` : null;
}

export const esCorreo = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v ?? "").trim()) && String(v).length <= 254;
export const esTelefono = (v) => /^\+?[0-9]{8,15}$/.test(String(v ?? "").trim());
export const esIdPedido = (v) => /^o-\d{8}-\d{6}$/.test(String(v ?? "").trim());

// Cada regla devuelve un texto de error o "" si está bien
export const reglas = {
  obligatorio: (v, nombre) => (String(v ?? "").trim() ? "" : `${nombre} es obligatorio.`),
  largo: (v, nombre, min, max) => {
    const n = String(v ?? "").trim().length;
    return n < min ? `${nombre} debe tener al menos ${min} caracteres.` : n > max ? `${nombre} no puede superar ${max} caracteres.` : "";
  },
  correo: (v) => (esCorreo(v) ? "" : "Ingresa un correo válido, por ejemplo nombre@dominio.cl."),
  telefono: (v) => (esTelefono(v) ? "" : "Teléfono inválido. Usa de 8 a 15 dígitos, por ejemplo +56912345678."),
  run: (v) => (normalizarRun(v) ? "" : "RUN inválido. Revisa el número y el dígito verificador (ej. 12345678-5)."),
  clave: (v) => (String(v ?? "").length >= 10 ? (String(v).length <= 128 ? "" : "La contraseña no puede superar 128 caracteres.") : "La contraseña debe tener al menos 10 caracteres."),
};

// Valida un objeto de valores con un mapa { campo: [fn(valor) => error, ...] }. Devuelve { campo: error }.
export function validar(valores, esquema) {
  const errores = {};
  for (const [campo, fns] of Object.entries(esquema)) {
    for (const fn of fns) {
      const e = fn(valores[campo], valores);
      if (e) { errores[campo] = e; break; }
    }
  }
  return errores;
}
