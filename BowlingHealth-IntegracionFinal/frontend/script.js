// Los productos ya no estan escritos aqui: se piden al backend (servicio inventory) al cargar la pagina.
// Cada producto queda con la forma { id, categoria, nombre, descripcion, precio, imagen }.
let productos = [];

//Elementos del HTML y utilidades
const contenedor   = document.querySelector("#lista-productos");
const dlgCarrito   = document.querySelector("#dlg-carrito");
const itemsCarrito = document.querySelector("#items-carrito");

//convierte los numeros en precios de forma CLP
function formatearPrecio(precio) {
    return new Intl.NumberFormat('es-CL', {
        style: 'currency',
        currency: 'CLP'
    }).format(precio);
}

// Los textos que vienen del backend se escapan antes de insertarlos con innerHTML
// para que un nombre o descripcion con codigo HTML no se ejecute en la pagina.
function escapar(texto) {
    return String(texto ?? "").replace(/[&<>"']/g, (c) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
}

// Muestra un texto en un parrafo de mensajes. esError cambia el color a rojo.
function mostrarMensaje(elemento, texto, esError = false) {
    elemento.textContent = texto;
    elemento.classList.toggle("mensaje--error", esError);
}

// Pide los productos disponibles al backend y los adapta a los nombres que usa esta pagina
async function cargarProductos() {
    const respuesta = await api(API.inventory, "/products?size=50");
    productos = respuesta.items.map((p) => ({
        id: p.id,
        categoria: p.category,
        nombre: p.name,
        descripcion: p.description,
        precio: p.price,
        imagen: p.imageUrl || "img/logo.png"   // si el producto no trae foto se usa el logo
    }));
}

// Pide las promociones vigentes y las dibuja
async function cargarPromos() {
    const lista = document.querySelector("#lista-promos");
    const promos = await api(API.inventory, "/promos");

    if (promos.length === 0) {
        lista.innerHTML = '<p class="vacio">No hay promociones vigentes por ahora.</p>';
        return;
    }

    lista.innerHTML = promos.map((p) => `
      <article class="promo">
        <div class="promo__texto">
          <span class="promo__etiqueta">${escapar(p.discountPct)}% dcto.</span>
          <h3>${escapar(p.title)}</h3>
          <p>${escapar(p.description)}</p>
        </div>
      </article>
    `).join("");
}

//carrito que guarda los productos que el usuario ha agregado
// Debe llamarse despues de cargarProductos(): descarta del carrito lo que ya no existe en el menu
function cargarCarrito() {
    try {
        const guardado = JSON.parse(localStorage.getItem("carrito")) || [];
        return guardado.filter((item) =>
            productos.some((p) => p.id === item.id) && item.cantidad > 0
        );
    } catch (error) {
        return [];
    }
}
//se encarga de guardar los datos dentro del carrito en el local storage del navegador
function guardarCarrito() {
    try {
        localStorage.setItem("carrito", JSON.stringify(carrito));
    } catch (error) {
    }
}

// Se llena al terminar de cargar los productos (ver el final de este archivo)
let carrito = [];

//productos que se muestran en la pagina, dependiendo de la categoria que el usuario seleccione
function mostrarProductos(categoria = "todos") {
    const lista = categoria === "todos"
        ? productos
        : productos.filter((p) => p.categoria === categoria);

    contenedor.innerHTML = lista.map((p) => `
      <article class="tarjeta">
        <img class="tarjeta__imagen" src="${escapar(p.imagen)}" alt="${escapar(p.nombre)}" loading="lazy">
        <h3>${escapar(p.nombre)}</h3>
        <p>${escapar(p.descripcion)}</p>
        <p class="tarjeta__precio">${formatearPrecio(p.precio)}</p>
        <button class="btn-principal" data-agregar="${p.id}">Agregar</button>
      </article>
    `).join("");
}

//funcion que se encarga de agregar los productos al carrito
function agregarAlCarrito(id) {
    const existente = carrito.find((item) => item.id === id);

// Si el producto ya estaba en el carrito, aumentamos la cantidad. Si no, lo agregamos con cantidad 1.
  if (existente) {
    existente.cantidad++;
  } else {
    carrito.push({ id: id, cantidad: 1 });
  }

  actualizarCarrito();
}

function cambiarCantidad(id, cambio) {
  const item = carrito.find((i) => i.id === id);
  if (!item) return;

  item.cantidad += cambio;

  // Si la cantidad llega a 0, sacamos el producto del carrito
  carrito = carrito.filter((i) => i.cantidad > 0);

  actualizarCarrito();
}

// Vuelve a dibujar el carrito, el total y el contador
function actualizarCarrito() {
  let total = 0;
  let cantidadTotal = 0;

  if (carrito.length === 0) {
    itemsCarrito.innerHTML = '<p class="vacio">Tu carrito está vacío. Agrega un plato del menú.</p>';
  } else {
    itemsCarrito.innerHTML = carrito.map((item) => {
      const p = productos.find((prod) => prod.id === item.id);
      const subtotal = p.precio * item.cantidad;

      total += subtotal;
      cantidadTotal += item.cantidad;

      return `
        <div class="item">
          <strong>${escapar(p.nombre)}</strong>
          <span>${formatearPrecio(subtotal)}</span>
          <div class="item__controles">
            <button type="button" data-restar="${item.id}" aria-label="Quitar uno">−</button>
            <span>${item.cantidad}</span>
            <button type="button" data-sumar="${item.id}" aria-label="Agregar uno">+</button>
          </div>
        </div>
      `;
    }).join("");
  }

  // Este total es solo informativo: el valor real (con despacho) lo calcula el backend al crear el pedido
  document.querySelector("#total-carrito").textContent = formatearPrecio(total);
  document.querySelector("#contador-carrito").textContent = cantidadTotal;
  document.querySelector("#btn-vaciar").disabled = carrito.length === 0;
  document.querySelector("#btn-pagar").disabled = carrito.length === 0;

  guardarCarrito();
}

// Botones "Agregar" de las tarjetas
contenedor.addEventListener("click", (evento) => {
  const boton = evento.target.closest("[data-agregar]");
  if (boton) {
    agregarAlCarrito(Number(boton.dataset.agregar));
  }
});

// Botones + y − dentro del carrito
itemsCarrito.addEventListener("click", (evento) => {
  const sumar  = evento.target.closest("[data-sumar]");
  const restar = evento.target.closest("[data-restar]");

  if (sumar)  cambiarCantidad(Number(sumar.dataset.sumar), 1);
  if (restar) cambiarCantidad(Number(restar.dataset.restar), -1);
});

// Vaciar el carrito
document.querySelector("#btn-vaciar").addEventListener("click", () => {
  carrito = [];
  actualizarCarrito();
});

const msgCarrito = document.querySelector("#msg-carrito");

// Abrir el carrito con el botón
document.querySelector("#btn-carrito").addEventListener("click", () => {
  mostrarMensaje(msgCarrito, "");
  dlgCarrito.showModal();
});

// Cerrar cualquier ventana con la ✕ o haciendo clic en el fondo oscuro
document.querySelectorAll("dialog").forEach((dialogo) => {
  dialogo.addEventListener("click", (evento) => {
    const clicEnFondo  = evento.target === dialogo;
    const clicEnCerrar = evento.target.closest("[data-cerrar]");
    if (clicEnFondo || clicEnCerrar) dialogo.close();
  });
});

// Filtros: Todos / Bowls / Wraps / Ensaladas
const filtros = document.querySelector(".filtros");

if (filtros) {
  filtros.addEventListener("click", (evento) => {
    const boton = evento.target.closest(".filtro");
    if (!boton) return;

    document.querySelectorAll(".filtro").forEach((b) => b.classList.remove("activo"));
    boton.classList.add("activo");

    mostrarProductos(boton.dataset.categoria);
  });
}

// Flecha ↑ del móvil: volver arriba
document.querySelector("#btn-subir").addEventListener("click", () => {
  window.scrollTo({ top: 0, behavior: "smooth" });
});

// ---------------------------------------------------------------
// Sesion de usuario (login, registro y salir)
// ---------------------------------------------------------------
const dlgLogin     = document.querySelector("#dlg-login");
const formLogin    = document.querySelector("#form-login");
const btnLogin     = document.querySelector("#btn-login");
const msgLogin     = document.querySelector("#msg-login");

const dlgRegistro  = document.querySelector("#dlg-registro");
const formRegistro = document.querySelector("#form-registro");
const msgRegistro  = document.querySelector("#msg-registro");

// Leer y guardar el nombre del usuario en el navegador (solo para mostrarlo en el boton)
function cargarUsuario() {
  try {
    return JSON.parse(localStorage.getItem("usuario"));
  } catch (error) {
    return null;
  }
}

function guardarUsuario() {
  try {
    if (usuario) {
      localStorage.setItem("usuario", JSON.stringify(usuario));
    } else {
      localStorage.removeItem("usuario");
    }
  } catch (error) {
  }
}

// null si nadie ha iniciado sesion. Si no hay token guardado, se ignora el usuario guardado.
let usuario = sesion.access ? cargarUsuario() : null;

// El botón dice "Log In" o "Hola, nombre · Salir" según el caso
function actualizarBotonLogin() {
  btnLogin.textContent = usuario ? "Hola, " + usuario.nombre + " · Salir" : "Log In";
}

// Si el refresh token vencio, api.js avisa con este evento
window.addEventListener("sesion-expirada", () => {
  usuario = null;
  actualizarBotonLogin();
});

// Clic en el botón: si hay sesión, la cierra; si no, abre el formulario
btnLogin.addEventListener("click", async () => {
  if (!usuario) {
    mostrarMensaje(msgLogin, "");
    dlgLogin.showModal();
    return;
  }

  try {
    // El backend invalida el refresh token. El cuerpo es una funcion para usar el token vigente en cada intento.
    await api(API.clients, "/auth/logout", {
      method: "POST",
      auth: true,
      body: () => ({ refreshToken: sesion.refresh })
    });
  } catch (error) {
    // Aunque falle (por ejemplo sin conexion) la sesion se cierra en este navegador
  }
  sesion.borrar();
  usuario = null;
  actualizarBotonLogin();
});

// Al enviar el formulario de login
formLogin.addEventListener("submit", async (evento) => {
  evento.preventDefault();   // evita que la página se recargue
  mostrarMensaje(msgLogin, "");

  try {
    const tokens = await api(API.clients, "/auth/login", {
      method: "POST",
      body: {
        email: document.querySelector("#correo").value.trim(),
        password: document.querySelector("#clave").value
      }
    });

    // Esta tienda es solo para clientes; el personal interno usa otras pantallas
    if (tokens.role !== "CLIENTE") {
      mostrarMensaje(msgLogin, "Esta tienda es solo para clientes.", true);
      return;
    }

    sesion.guardar(tokens);
    const perfil = await api(API.clients, "/clients/me", { auth: true });
    usuario = { correo: perfil.email, nombre: perfil.name };
    guardarUsuario();
    actualizarBotonLogin();

    formLogin.reset();   // limpia los campos
    dlgLogin.close();
  } catch (error) {
    mostrarMensaje(msgLogin, error.message, true);
  }
});

// Pasar del login al registro
document.querySelector("#btn-ir-registro").addEventListener("click", () => {
  dlgLogin.close();
  mostrarMensaje(msgRegistro, "");
  dlgRegistro.showModal();
});

// Al enviar el formulario de registro
formRegistro.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  mostrarMensaje(msgRegistro, "");

  const correo = document.querySelector("#reg-correo").value.trim();

  try {
    const respuesta = await api(API.clients, "/auth/register", {
      method: "POST",
      body: {
        email: correo,
        password: document.querySelector("#reg-clave").value,
        name: document.querySelector("#reg-nombre").value.trim(),
        run: document.querySelector("#reg-run").value.trim(),
        phone: document.querySelector("#reg-telefono").value.trim()
      }
    });

    if (respuesta.devToken) {
      // Solo en desarrollo (DEV_EXPOSE_TOKENS=true en el backend): el backend devuelve el token de
      // verificacion en la respuesta y se usa de inmediato. En produccion llegaria por correo.
      await api(API.clients, "/auth/verify-email", {
        method: "POST",
        body: { email: correo, token: respuesta.devToken }
      });
      formRegistro.reset();
      dlgRegistro.close();
      mostrarMensaje(msgLogin, "Cuenta creada. Ya puedes iniciar sesión.");
      dlgLogin.showModal();
    } else {
      // El backend responde lo mismo exista o no el correo, por eso el mensaje es generico
      mostrarMensaje(msgRegistro, respuesta.message);
    }
  } catch (error) {
    mostrarMensaje(msgRegistro, error.message, true);
  }
});

// ---------------------------------------------------------------
// Compra: direccion, pedido y pago
// ---------------------------------------------------------------
const dlgDireccion  = document.querySelector("#dlg-direccion");
const formDireccion = document.querySelector("#form-direccion");
const msgDireccion  = document.querySelector("#msg-direccion");

// Boton "Pagar" del carrito
const btnPagar = document.querySelector("#btn-pagar");
btnPagar.addEventListener("click", async () => {
  mostrarMensaje(msgCarrito, "");
  if (carrito.length === 0 || btnPagar.disabled) return;

  // Sin sesion no se puede comprar: se abre el login
  if (!sesion.access) {
    dlgCarrito.close();
    mostrarMensaje(msgLogin, "Inicia sesión para continuar con tu compra.");
    dlgLogin.showModal();
    return;
  }

  btnPagar.disabled = true;   // evita crear dos pedidos por doble clic (el backend aun no implementa Idempotency-Key)
  try {
    const direcciones = await api(API.clients, "/clients/me/addresses", { auth: true });

    // Si el cliente aun no tiene direccion, se la pedimos antes de crear el pedido
    if (direcciones.length === 0) {
      dlgCarrito.close();
      mostrarMensaje(msgDireccion, "");
      dlgDireccion.showModal();
      return;
    }

    // Se usa la primera direccion guardada
    await crearPedido(direcciones[0].id);
  } catch (error) {
    mostrarMensaje(msgCarrito, error.message, true);
  } finally {
    btnPagar.disabled = false;
  }
});

// Guarda la direccion y sigue con la compra
formDireccion.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  mostrarMensaje(msgDireccion, "");

  const notas = document.querySelector("#dir-notas").value.trim();
  const cuerpo = {
    alias: document.querySelector("#dir-alias").value.trim(),
    street: document.querySelector("#dir-calle").value.trim(),
    number: document.querySelector("#dir-numero").value.trim(),
    commune: document.querySelector("#dir-comuna").value.trim(),
    city: document.querySelector("#dir-ciudad").value.trim()
  };
  if (notas) cuerpo.notes = notas;   // el backend rechaza campos vacios que no sean validos

  try {
    const direccion = await api(API.clients, "/clients/me/addresses", { method: "POST", auth: true, body: cuerpo });
    formDireccion.reset();
    dlgDireccion.close();
    mostrarMensaje(msgCarrito, "");
    dlgCarrito.showModal();
    await crearPedido(direccion.id);
  } catch (error) {
    if (dlgDireccion.open) {
      mostrarMensaje(msgDireccion, error.message, true);
    } else {
      mostrarMensaje(msgCarrito, error.message, true);
    }
  }
});

// Crea el pedido y despues inicia el pago.
// Solo se envian ids y cantidades: el backend busca los precios reales, suma el despacho y calcula el total.
async function crearPedido(addressId) {
  mostrarMensaje(msgCarrito, "Creando tu pedido...");

  const pedido = await api(API.orders, "/orders", {
    method: "POST",
    auth: true,
    body: {
      addressId: addressId,
      items: carrito.map((item) => ({ productId: item.id, quantity: item.cantidad }))
    }
  });

  // El pedido ya existe: el carrito se vacia aunque el inicio del pago falle despues
  const refPedido = ultimoCid;   // x-correlation-id de la llamada que creo el pedido (para enlazarlo con los logs)
  carrito = [];
  actualizarCarrito();

  try {
    await api(API.payments, "/payments", {
      method: "POST",
      auth: true,
      body: { orderId: pedido.id }
    });
    mostrarMensaje(
      msgCarrito,
      "Pedido " + pedido.id + " creado. Total con despacho: " + formatearPrecio(pedido.total) +
      ". Queda pendiente de pago. Ref. de operación: " + refPedido
    );
  } catch (error) {
    mostrarMensaje(
      msgCarrito,
      "Pedido " + pedido.id + " creado, pero no se pudo iniciar el pago: " + error.message,
      true
    );
  }
}

// ---------------------------------------------------------------
// Arranque de la pagina
// ---------------------------------------------------------------
actualizarBotonLogin();

// El orden importa: primero se cargan los productos y recien despues se lee el carrito guardado,
// porque cargarCarrito() compara con la lista de productos.
(async function iniciar() {
  try {
    await cargarProductos();
  } catch (error) {
    contenedor.innerHTML = '<p class="vacio">No se pudo cargar el menú. Revisa que el backend esté encendido.</p>';
    return;
  }

  carrito = cargarCarrito();
  mostrarProductos();
  actualizarCarrito();

  // Las promos no son criticas: si fallan, el menu igual funciona
  try {
    await cargarPromos();
  } catch (error) {
    document.querySelector("#lista-promos").innerHTML = '<p class="vacio">No se pudieron cargar las promociones.</p>';
  }
})();
