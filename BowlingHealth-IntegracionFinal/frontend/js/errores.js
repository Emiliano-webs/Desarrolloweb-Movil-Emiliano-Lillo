// Traduce los errores del backend a mensajes claros para el usuario final (RNF: mensajes informativos).
const CAMPOS = {
  email: "Correo", password: "Contraseña", name: "Nombre", run: "RUN", phone: "Teléfono", token: "Código de verificación",
  alias: "Nombre de la dirección", street: "Calle", number: "Número", commune: "Comuna", city: "Ciudad", notes: "Indicaciones",
  reason: "Motivo", price: "Precio", stock: "Stock", category: "Categoría", description: "Descripción", imageUrl: "Imagen",
  role: "Rol", status: "Estado", addressId: "Dirección", items: "Productos", quantity: "Cantidad", desde: "Fecha desde", hasta: "Fecha hasta",
};

export class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.extra = extra;   // details, fields, productId, cid, etc.
  }
}

const ES = /[áéíóúñ¿¡]|debe|inválid|requerid|obligatori|mínimo|máximo/i;   // mensaje de zod ya escrito en español

export function mensajeAmigable(e) {
  if (!(e instanceof ApiError)) return e?.message || "Ocurrió un error inesperado.";
  const { status, code, extra } = e;
  const ref = extra.cid && status >= 500 ? ` (Ref. ${extra.cid})` : "";

  if (code === "NETWORK") return "No pudimos conectar con el servidor. Revisa tu conexión e inténtalo nuevamente.";
  if (code === "VALIDATION_ERROR" && Array.isArray(extra.details) && extra.details.length) {
    const lineas = extra.details.map((d) => {
      const nombre = CAMPOS[String(d.field).split(".").pop()] ?? d.field ?? "Dato";
      return `${nombre}: ${ES.test(d.message) ? d.message : "el valor ingresado no es válido"}`;
    });
    return "Revisa los datos ingresados. " + lineas.join(" · ");
  }
  switch (code) {
    case "INVALID_CREDENTIALS": return "Correo o contraseña incorrectos.";
    case "EMAIL_NOT_VERIFIED": return "Aún no verificas tu correo. Ingresa el código de verificación que te enviamos.";
    case "ACCOUNT_LOCKED": return "Tu cuenta está bloqueada temporalmente por varios intentos fallidos. Inténtalo en 15 minutos.";
    case "ACCOUNT_DISABLED": return "Tu cuenta está deshabilitada. Comunícate con el local.";
    case "INVALID_TOKEN": return "El código de verificación no es válido o ya venció. Puedes solicitar uno nuevo.";
    case "PASSWORD_REQUIRED": return "Debes definir una contraseña de al menos 10 caracteres para activar tu cuenta.";
    case "INVALID_RUN": return "El RUN ingresado no es válido. Revisa el número y el dígito verificador.";
    case "INVALID_REFRESH_TOKEN": return "Tu sesión expiró. Inicia sesión nuevamente.";
    case "PRODUCT_UNAVAILABLE": return "Uno de los productos del carrito ya no está disponible. Quítalo e inténtalo otra vez.";
    case "INSUFFICIENT_STOCK": return "No hay stock suficiente de uno de los productos. Reduce la cantidad e inténtalo otra vez.";
    case "ORDER_NOT_PAID": return "Solo se pueden vender pedidos con el pago confirmado.";
    case "ALREADY_SOLD": return "Este pedido ya tiene una venta registrada.";
    case "LAST_ADMIN": return "No se puede deshabilitar ni cambiar el rol del último administrador.";
    case "RATE_LIMITED": return "Demasiados intentos en poco tiempo. Espera un momento e inténtalo otra vez.";
    case "PAYLOAD_TOO_LARGE": return "Los datos enviados son demasiado grandes.";
    case "DEPENDENCY_ERROR":
    case "DEPENDENCY_UNAVAILABLE":
    case "UPSTREAM_UNAVAILABLE":
    case "SECRET_MANAGER_UNAVAILABLE":
    case "AUTH_UNAVAILABLE": return "Un servicio del sistema no está disponible por ahora. Inténtalo nuevamente en unos minutos." + ref;
  }
  if (status === 401) return "Tu sesión expiró o no es válida. Inicia sesión nuevamente.";
  if (status === 403) return "No tienes permisos para realizar esta operación.";
  if (status === 429) return "Demasiados intentos en poco tiempo. Espera un momento e inténtalo otra vez.";
  if (status >= 500) return "Ocurrió un problema en el servidor. Inténtalo nuevamente en unos minutos." + ref;
  return e.message || "No se pudo completar la operación.";
}
