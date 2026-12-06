// Mantenedor de clientes (CU3 Administrar Clientes · RF 5, 6 y 10): registro presencial, búsqueda y edición. Solo ADMIN.
import { api } from "../api.js";
import { mensajeAmigable } from "../errores.js";
import { reglas, validar } from "../validators.js";
import { ESTADOS_USUARIO, abrirModal, badge, campo, campoSelect, cerrarModal, estadoCargando, h, mensaje, mostrarErrores, ocupado, paginador, render, toast, valores, vacio } from "../ui.js";
import { abrirVerificacion } from "./auth.js";

export async function vistaAdminClientes(cont) {
  let page = 1, q = "";
  render(cont, h`
    <h1>Clientes</h1>
    <p class="nota">Registra clientes que se presentan en el local y administra los registrados por la web. El correo debe verificarse antes de que el cliente pueda comprar.</p>
    <div class="barra">
      <button type="button" class="btn btn--primario" id="nuevo">Registrar cliente</button>
      <form id="f-buscar" class="buscador" role="search"><label for="q" class="solo-lectores">Buscar</label><input id="q" type="search" placeholder="Nombre, correo o RUN" maxlength="100"><button class="btn btn--secundario" type="submit">Buscar</button></form>
    </div>
    <div id="tabla">${estadoCargando()}</div><div id="pag"></div>`);

  const cargar = async () => {
    const tabla = cont.querySelector("#tabla");
    try {
      const r = await api("/admin/clients", { auth: true, query: { q, page, size: 10 } });
      tabla._items = r.items;
      render(tabla, r.items.length ? h`<div class="tabla-wrap"><table class="tabla tabla--apilable"><thead><tr><th>Nombre</th><th>Correo</th><th>RUN</th><th>Teléfono</th><th>Estado</th><th></th></tr></thead>
        <tbody>${r.items.map((c) => h`<tr><td data-label="Nombre">${c.name}</td><td data-label="Correo">${c.email}</td><td data-label="RUN">${c.runMasked}</td><td data-label="Teléfono">${c.phone}</td>
        <td data-label="Estado">${badge(ESTADOS_USUARIO, c.status)}</td><td><button type="button" class="btn btn--secundario" data-editar="${c.id}">Editar</button></td></tr>`)}</tbody></table></div>`
        : vacio(q ? "No se encontraron clientes con esa búsqueda." : "Aún no hay clientes registrados."));
      paginador(cont.querySelector("#pag"), r, (p) => { page = p; cargar(); });
    } catch (e) { render(tabla, h`<p class="mensaje mensaje--error">${mensajeAmigable(e)}</p>`); }
  };

  cont.querySelector("#f-buscar").onsubmit = (e) => { e.preventDefault(); q = cont.querySelector("#q").value.trim(); page = 1; cargar(); };
  cont.querySelector("#nuevo").onclick = () => registrarCliente(cargar);
  cont.addEventListener("click", (e) => {
    const b = e.target.closest("[data-editar]");
    if (b) editarCliente(cont.querySelector("#tabla")._items.find((c) => c.id === b.dataset.editar), cargar);
  });
  await cargar();
}

function registrarCliente(alCrear) {
  const cuerpo = abrirModal("Registrar cliente en el local", h`
    <form id="f-cli" class="form" novalidate>
      ${campo({ name: "name", etiqueta: "Nombre completo", maxlength: 100, required: true })}
      ${campo({ name: "email", etiqueta: "Correo electrónico", tipo: "email", required: true, ayuda: "Debe ser real: se le enviará el código de verificación." })}
      ${campo({ name: "run", etiqueta: "RUN", placeholder: "12345678-5", maxlength: 12, required: true })}
      ${campo({ name: "phone", etiqueta: "Teléfono", tipo: "tel", placeholder: "+56912345678", required: true })}
      <p class="mensaje" id="m-cli" role="alert"></p>
      <div class="acciones"><button type="submit" class="btn btn--primario">Registrar</button><button type="button" class="btn btn--secundario" data-cerrar>Cancelar</button></div>
    </form>`, { ancho: "480px" });
  const form = cuerpo.querySelector("#f-cli");
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const v = valores(form);
    if (mostrarErrores(form, validar(v, { name: [(x) => reglas.largo(x, "El nombre", 2, 100)], email: [reglas.correo], run: [reglas.run], phone: [reglas.telefono] }))) return;
    await ocupado(form.querySelector("[type=submit]"), async () => {
      try {
        const c = await api("/admin/clients", { method: "POST", auth: true, body: { name: v.name.trim(), email: v.email.trim().toLowerCase(), run: v.run.trim(), phone: v.phone.trim() } });
        alCrear();
        render(cuerpo, h`<p class="exito"><span aria-hidden="true">✔</span> Cliente <strong>${c.name}</strong> registrado.</p>
          <p>Para activar su cuenta debe verificar su correo y definir su contraseña con el código que recibirá.</p>
          <div class="acciones">${c.devToken ? h`<button type="button" class="btn btn--primario" id="verificar-ahora">Completar verificación ahora</button>` : ""}<button type="button" class="btn btn--secundario" data-cerrar>Cerrar</button></div>`);
        cuerpo.querySelector("#verificar-ahora")?.addEventListener("click", () => abrirVerificacion({ email: c.email, token: c.devToken }));
      } catch (e) { mensaje(cuerpo.querySelector("#m-cli"), mensajeAmigable(e), true); }
    });
  });
}

function editarCliente(c, alGuardar) {
  const pendiente = c.status === "PENDING_VERIFICATION";
  const cuerpo = abrirModal("Editar cliente", h`
    <p class="nota">${c.email} · RUN ${c.runMasked}</p>
    <form id="f-edit" class="form" novalidate>
      ${campo({ name: "name", etiqueta: "Nombre completo", valor: c.name, maxlength: 100, required: true })}
      ${campo({ name: "phone", etiqueta: "Teléfono", tipo: "tel", valor: c.phone, required: true })}
      ${campo({ name: "run", etiqueta: "Corregir RUN (opcional)", maxlength: 12, placeholder: "Déjalo vacío para no cambiarlo" })}
      ${pendiente ? h`<p class="nota">Estado: correo sin verificar. El cliente se activa al verificar su correo.</p>`
        : campoSelect({ name: "status", etiqueta: "Estado", valor: c.status, opciones: [["ACTIVE", "Activo"], ["DISABLED", "Deshabilitado"]] })}
      <p class="mensaje" id="m-edit" role="alert"></p>
      <div class="acciones"><button type="submit" class="btn btn--primario">Guardar cambios</button><button type="button" class="btn btn--secundario" data-cerrar>Cancelar</button></div>
    </form>`, { ancho: "480px" });
  const form = cuerpo.querySelector("#f-edit");
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const v = valores(form);
    if (mostrarErrores(form, validar(v, { name: [(x) => reglas.largo(x, "El nombre", 2, 100)], phone: [reglas.telefono], run: [(x) => (x.trim() ? reglas.run(x) : "")] }))) return;
    const body = {};
    if (v.name.trim() !== c.name) body.name = v.name.trim();
    if (v.phone.trim() !== c.phone) body.phone = v.phone.trim();
    if (v.run.trim()) body.run = v.run.trim();
    if (v.status && v.status !== c.status) body.status = v.status;
    if (!Object.keys(body).length) return mensaje(cuerpo.querySelector("#m-edit"), "No hay cambios para guardar.", true);
    await ocupado(form.querySelector("[type=submit]"), async () => {
      try { await api(`/admin/clients/${c.id}`, { method: "PUT", auth: true, body }); toast("Cliente actualizado."); cerrarModal(); alGuardar(); }
      catch (e) { mensaje(cuerpo.querySelector("#m-edit"), mensajeAmigable(e), true); }
    });
  });
}
