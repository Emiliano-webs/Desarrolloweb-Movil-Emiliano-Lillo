// Ayuda en línea y manual de usuario estructurado por perfil (RNF).
import { sesion } from "../session.js";
import { ESTADOS, h, render } from "../ui.js";

const GUIAS = {
  CLIENTE: ["Cliente", [
    ["Crear mi cuenta", ["Pulsa «Iniciar sesión» y luego «Crear cuenta».", "Completa nombre, correo real, RUN, teléfono y una contraseña de al menos 10 caracteres.", "Revisa tu correo, copia el código de verificación y pégalo en «Verificar correo»."]],
    ["Armar y pagar un pedido", ["En el Menú pulsa «Agregar al carrito» en cada plato y abre el carrito (🛒).", "Pulsa «Continuar con la compra», elige o agrega tu dirección de entrega y confirma.", "Pulsa «Ir a pagar» para pagar en la plataforma externa. Luego usa «Ya pagué: verificar estado».", "El pedido se prepara una vez confirmado el pago."]],
    ["Seguir o anular mi pedido", ["Entra a «Mis pedidos» y abre el detalle del pedido para ver su avance.", "Mientras esté pendiente de pago, pagado o vendido puedes pulsar «Anular compra» e indicar el motivo.", "Si ya está en preparación o en camino, comunícate con el local."]],
    ["Cambiar mis datos y direcciones", ["Entra a «Mi cuenta». Puedes editar tu nombre y teléfono y agregar o eliminar direcciones (máximo 10)."]],
  ]],
  CAJERO: ["Cajero virtual", [
    ["Realizar una venta", ["En «Caja» aparecen los pedidos con pago confirmado.", "Pulsa «Realizar venta» y confirma: el sistema emite la boleta con su número correlativo.", "Desde la boleta puedes pulsar «Imprimir boleta». Las últimas boletas de este equipo quedan en el historial inferior."]],
    ["Si un pedido no aparece", ["Solo se listan pedidos pagados que aún no tienen venta. Pulsa «Actualizar» o espera la actualización automática."]],
  ]],
  DESPACHO: ["Encargado de despacho", [
    ["Preparar pedidos", ["En «Despacho» los pedidos están en orden de llegada.", "Pulsa «Imprimir orden» para entregarla a cocina (incluye productos, dirección e indicaciones).", "Avanza el estado: Iniciar preparación → Marcar como listo → Salir a reparto → Confirmar entrega. No se puede retroceder."]],
  ]],
  ADMIN: ["Administrador / Dueño", [
    ["Reporte de ventas", ["Elige el período (máximo 366 días) y pulsa «Consultar». Puedes descargar el CSV o imprimir."]],
    ["Productos", ["Crea y edita productos, cambia su disponibilidad con el interruptor o dalos de baja. Un producto no disponible no se muestra a los clientes."]],
    ["Clientes", ["Registra clientes que llegan al local: el sistema envía un código a su correo y ellos definen su contraseña al verificarlo.", "Busca por nombre, correo o RUN y edita sus datos o su estado."]],
    ["Usuarios internos", ["Crea cajeros, encargados de despacho y administradores, cambia su rol o deshabilítalos. Siempre debe quedar al menos un administrador activo."]],
    ["Anular una compra", ["En «Anular compra» busca el pedido por su número, revisa su detalle e indica el motivo."]],
  ]],
};

export function vistaAyuda(cont) {
  const rol = sesion.rol;
  const roles = rol && GUIAS[rol] ? [rol] : ["CLIENTE"];
  render(cont, h`
    <h1>Ayuda</h1>
    <p>Guía paso a paso según tu perfil. Si algo no funciona, anota la <strong>Ref. de operación</strong> que aparece en los mensajes y entrégala al local.</p>
    ${roles.map((r) => h`<section class="panel"><h2>Guía para ${GUIAS[r][0]}</h2>
      ${GUIAS[r][1].map(([titulo, pasos]) => h`<details><summary>${titulo}</summary><ol>${pasos.map((p) => h`<li>${p}</li>`)}</ol></details>`)}</section>`)}
    <section class="panel"><h2>Estados de un pedido</h2>
      <ul class="estados">${Object.values(ESTADOS).map((e) => h`<li><span class="badge badge--${e.clase}">${e.texto}</span></li>`)}</ul>
      <p class="nota">Recorrido normal: Pendiente de pago → Pagado → Vendido → En preparación → Listo para despacho → En reparto → Entregado.</p></section>
    <section class="panel"><h2>Preguntas frecuentes</h2>
      <details><summary>No me llega el código de verificación</summary><p>Revisa la carpeta de spam y usa «Reenviar código» en la ventana de verificación. Verifica que el correo esté bien escrito.</p></details>
      <details><summary>Mi cuenta quedó bloqueada</summary><p>Tras varios intentos fallidos la cuenta se bloquea por 15 minutos. Espera y vuelve a intentar.</p></details>
      <details><summary>¿Hasta dónde despachan?</summary><p>Despachamos dentro de ${window.APP_CONFIG?.negocio?.coberturaKm ?? 3} km a la redonda del local.</p></details>
      <details><summary>Me equivoqué al hacer el pedido</summary><p>Entra a «Mis pedidos», abre el pedido y pulsa «Anular compra» mientras no esté en preparación.</p></details>
    </section>`);
}
