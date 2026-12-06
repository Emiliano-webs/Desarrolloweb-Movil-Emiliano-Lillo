// Mantenedor de usuarios internos (CU2 Administrar Usuarios · RF 10): crear, cambiar rol y habilitar/deshabilitar. Solo ADMIN.
import { api } from "../api.js";
import { mensajeAmigable } from "../errores.js";
import { reglas, validar } from "../validators.js";
import { ESTADOS_USUARIO, ROLES, abrirModal, badge, campo, campoSelect, cerrarModal, confirmar, estadoCargando, h, mensaje, mostrarErrores, ocupado, paginador, render, toast, valores, vacio } from "../ui.js";

const ROLES_INTERNOS = ["ADMIN", "CAJERO", "DESPACHO"];

export async function vistaAdminUsuarios(cont) {
  let page = 1, role = "", status = "";
  render(cont, h`
    <h1>Usuarios internos</h1>
    <p class="nota">Personal del local: administradores, cajeros virtuales y encargados de despacho. El rol define a qué pantallas puede entrar cada persona.</p>
    <div class="barra">
      <button type="button" class="btn btn--primario" id="nuevo">Nuevo usuario</button>
      ${campoSelect({ name: "role", etiqueta: "Rol", opciones: [["", "Todos"], ...ROLES_INTERNOS.map((r) => [r, ROLES[r]])] })}
      ${campoSelect({ name: "status", etiqueta: "Estado", opciones: [["", "Todos"], ["ACTIVE", "Activo"], ["DISABLED", "Deshabilitado"], ["PENDING_VERIFICATION", "Correo sin verificar"]] })}
    </div>
    <div id="tabla">${estadoCargando()}</div><div id="pag"></div>`);

  const cargar = async () => {
    const tabla = cont.querySelector("#tabla");
    try {
      const r = await api("/admin/users", { auth: true, query: { role, status, page, size: 10 } });
      tabla._items = r.items;
      render(tabla, r.items.length ? h`<div class="tabla-wrap"><table class="tabla tabla--apilable"><thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>${r.items.map((u) => h`<tr><td data-label="Nombre">${u.name}</td><td data-label="Correo">${u.email}</td><td data-label="Rol">${ROLES[u.role] ?? u.role}</td><td data-label="Estado">${badge(ESTADOS_USUARIO, u.status)}</td>
          <td class="acciones"><button type="button" class="btn btn--secundario" data-rol="${u.id}">Cambiar rol</button>
          ${u.status === "DISABLED" ? h`<button type="button" class="btn btn--primario" data-estado="${u.id}" data-a="ACTIVE">Habilitar</button>` : u.status === "ACTIVE" ? h`<button type="button" class="btn btn--peligro-suave" data-estado="${u.id}" data-a="DISABLED">Deshabilitar</button>` : ""}</td></tr>`)}</tbody></table></div>`
        : vacio("No hay usuarios con esos filtros."));
      paginador(cont.querySelector("#pag"), r, (p) => { page = p; cargar(); });
    } catch (e) { render(tabla, h`<p class="mensaje mensaje--error">${mensajeAmigable(e)}</p>`); }
  };

  cont.querySelector("[name=role]").onchange = (e) => { role = e.target.value; page = 1; cargar(); };
  cont.querySelector("[name=status]").onchange = (e) => { status = e.target.value; page = 1; cargar(); };
  cont.querySelector("#nuevo").onclick = () => nuevoUsuario(cargar);
  cont.addEventListener("click", async (e) => {
    const r = e.target.closest("[data-rol]"), s = e.target.closest("[data-estado]");
    const usuario = (id) => cont.querySelector("#tabla")._items.find((u) => u.id === id);
    if (r) cambiarRol(usuario(r.dataset.rol), cargar);
    if (s) {
      const u = usuario(s.dataset.estado), a = s.dataset.a;
      if (!(await confirmar(`${a === "ACTIVE" ? "¿Habilitar" : "¿Deshabilitar"} a ${u.name}? Sus sesiones abiertas se cerrarán.`, { aceptar: a === "ACTIVE" ? "Habilitar" : "Deshabilitar", peligro: a === "DISABLED" }))) return;
      await ocupado(s, async () => {
        try { await api(`/admin/users/${u.id}`, { method: "PUT", auth: true, body: { status: a } }); toast("Estado actualizado."); }
        catch (er) { toast(mensajeAmigable(er), "error", 7000); }
        cargar();
      });
    }
  });
  await cargar();
}

function nuevoUsuario(alCrear) {
  const cuerpo = abrirModal("Nuevo usuario interno", h`
    <form id="f-user" class="form" novalidate>
      ${campo({ name: "name", etiqueta: "Nombre completo", maxlength: 100, required: true })}
      ${campo({ name: "email", etiqueta: "Correo", tipo: "email", required: true })}
      ${campoSelect({ name: "role", etiqueta: "Rol", valor: "CAJERO", opciones: ROLES_INTERNOS.map((r) => [r, ROLES[r]]) })}
      <p class="mensaje" id="m-user" role="alert"></p>
      <div class="acciones"><button type="submit" class="btn btn--primario">Crear usuario</button><button type="button" class="btn btn--secundario" data-cerrar>Cancelar</button></div>
    </form>`, { ancho: "480px" });
  const form = cuerpo.querySelector("#f-user");
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const v = valores(form);
    if (mostrarErrores(form, validar(v, { name: [(x) => reglas.largo(x, "El nombre", 2, 100)], email: [reglas.correo] }))) return;
    await ocupado(form.querySelector("[type=submit]"), async () => {
      try {
        const u = await api("/admin/users", { method: "POST", auth: true, body: { name: v.name.trim(), email: v.email.trim().toLowerCase(), role: v.role } });
        alCrear();
        render(cuerpo, h`<p class="exito"><span aria-hidden="true">✔</span> Usuario <strong>${u.name}</strong> creado como ${ROLES[u.role]}.</p>
          ${u.temporaryPassword ? h`<p>Contraseña temporal (se muestra una sola vez):</p><p><code class="clave">${u.temporaryPassword}</code> <button type="button" class="btn btn--secundario" id="copiar">Copiar</button></p>
            <p class="nota">Entrégasela de forma segura. Modo desarrollo: en producción no se muestra en pantalla.</p>`
          : h`<p class="nota">El servidor no muestra la contraseña temporal en este modo. Debe entregarse por el canal definido por el local.</p>`}
          <div class="acciones acciones--fin"><button type="button" class="btn btn--primario" data-cerrar>Listo</button></div>`);
        cuerpo.querySelector("#copiar")?.addEventListener("click", async () => { try { await navigator.clipboard.writeText(u.temporaryPassword); toast("Contraseña copiada.", "ok", 2000); } catch { toast("No se pudo copiar; selecciónala y cópiala a mano.", "warn"); } });
      } catch (e) { mensaje(cuerpo.querySelector("#m-user"), mensajeAmigable(e), true); }
    });
  });
}

function cambiarRol(u, alCambiar) {
  const cuerpo = abrirModal("Cambiar rol", h`
    <p>Usuario: <strong>${u.name}</strong> (${u.email}). Al cambiar el rol se cierran sus sesiones abiertas.</p>
    <form id="f-rol" class="form">
      ${campoSelect({ name: "role", etiqueta: "Nuevo rol", valor: u.role, opciones: ROLES_INTERNOS.map((r) => [r, ROLES[r]]) })}
      <p class="mensaje" id="m-rol" role="alert"></p>
      <div class="acciones"><button type="submit" class="btn btn--primario">Guardar</button><button type="button" class="btn btn--secundario" data-cerrar>Cancelar</button></div>
    </form>`, { ancho: "440px" });
  const form = cuerpo.querySelector("#f-rol");
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const role = valores(form).role;
    if (role === u.role) return mensaje(cuerpo.querySelector("#m-rol"), "Selecciona un rol distinto al actual.", true);
    await ocupado(form.querySelector("[type=submit]"), async () => {
      try { await api(`/admin/users/${u.id}`, { method: "PUT", auth: true, body: { role } }); toast("Rol actualizado."); cerrarModal(); alCambiar(); }
      catch (e) { mensaje(cuerpo.querySelector("#m-rol"), mensajeAmigable(e), true); }
    });
  });
}
