// Mi cuenta (CU3 · RF 5): datos personales y direcciones del cliente autenticado.
import { api } from "../api.js";
import { sesion } from "../session.js";
import { mensajeAmigable } from "../errores.js";
import { reglas, validar } from "../validators.js";
import { abrirModal, campo, cerrarModal, confirmar, estadoCargando, h, mensaje, mostrarErrores, ocupado, render, toast, valores } from "../ui.js";

export async function vistaCuenta(cont) {
  render(cont, h`<h1>Mi cuenta</h1>${estadoCargando()}`);
  let perfil, direcciones;
  try {
    [perfil, direcciones] = await Promise.all([api("/clients/me", { auth: true }), api("/clients/me/addresses", { auth: true })]);
  } catch (e) { render(cont, h`<h1>Mi cuenta</h1><p class="mensaje mensaje--error">${mensajeAmigable(e)}</p>`); return; }
  sesion.actualizarDatos({ nombre: perfil.name, correo: perfil.email });

  render(cont, h`
    <h1>Mi cuenta</h1>
    <section class="panel">
      <div class="panel__cabecera"><h2>Mis datos</h2><button type="button" class="btn btn--secundario" id="editar-perfil">Editar</button></div>
      <dl class="datos">
        <dt>Nombre</dt><dd>${perfil.name}</dd>
        <dt>Correo</dt><dd>${perfil.email}</dd>
        <dt>RUN</dt><dd>${perfil.runMasked}</dd>
        <dt>Teléfono</dt><dd>${perfil.phone}</dd>
      </dl>
      <p class="nota">Para corregir tu correo o RUN comunícate con el local.</p>
    </section>

    <section class="panel">
      <div class="panel__cabecera"><h2>Mis direcciones</h2><button type="button" class="btn btn--primario" id="nueva-dir" ${direcciones.length >= 10 ? "disabled" : ""}>Agregar dirección</button></div>
      ${direcciones.length ? h`<ul class="lista-tarjetas">${direcciones.map((d) => h`
        <li class="direccion"><div><strong>${d.alias}</strong><br>${d.street} ${d.number}, ${d.commune}, ${d.city}${d.notes ? h`<br><small>${d.notes}</small>` : ""}</div>
        <button type="button" class="btn btn--peligro-suave" data-borrar="${d.id}" aria-label="Eliminar dirección ${d.alias}">Eliminar</button></li>`)}</ul>`
        : h`<p class="vacio">Aún no tienes direcciones. Agrega una para recibir tus pedidos.</p>`}
      ${direcciones.length >= 10 ? h`<p class="nota">Llegaste al máximo de 10 direcciones.</p>` : ""}
    </section>`);

  cont.querySelector("#editar-perfil").onclick = () => editarPerfil(perfil, () => vistaCuenta(cont));
  cont.querySelector("#nueva-dir").onclick = () => nuevaDireccion(() => vistaCuenta(cont));
  cont.querySelectorAll("[data-borrar]").forEach((b) => b.addEventListener("click", async () => {
    if (!(await confirmar("¿Eliminar esta dirección? Los pedidos ya realizados conservan su copia.", { titulo: "Eliminar dirección", aceptar: "Eliminar", peligro: true }))) return;
    try { await api(`/clients/me/addresses/${b.dataset.borrar}`, { method: "DELETE", auth: true }); toast("Dirección eliminada."); vistaCuenta(cont); }
    catch (e) { toast(mensajeAmigable(e), "error"); }
  }));
}

function editarPerfil(perfil, alGuardar) {
  const cuerpo = abrirModal("Editar mis datos", h`
    <form id="f-perfil" class="form" novalidate>
      ${campo({ name: "name", etiqueta: "Nombre completo", valor: perfil.name, maxlength: 100, required: true })}
      ${campo({ name: "phone", etiqueta: "Teléfono", tipo: "tel", valor: perfil.phone, required: true })}
      <p class="mensaje" id="m-perfil" role="alert"></p>
      <button type="submit" class="btn btn--primario">Guardar cambios</button>
    </form>`, { ancho: "440px" });
  const form = cuerpo.querySelector("#f-perfil");
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const v = valores(form);
    if (mostrarErrores(form, validar(v, { name: [(x) => reglas.largo(x, "El nombre", 2, 100)], phone: [reglas.telefono] }))) return;
    await ocupado(form.querySelector("[type=submit]"), async () => {
      try {
        await api("/clients/me", { method: "PUT", auth: true, body: { name: v.name.trim(), phone: v.phone.trim() } });
        toast("Datos actualizados."); cerrarModal(); alGuardar();
      } catch (e) { mensaje(cuerpo.querySelector("#m-perfil"), mensajeAmigable(e), true); }
    });
  });
}

export function nuevaDireccion(alGuardar) {
  const cuerpo = abrirModal("Nueva dirección", h`
    <form id="f-dir" class="form" novalidate>
      ${campo({ name: "alias", etiqueta: "Nombre de la dirección", placeholder: "Casa", maxlength: 40, required: true })}
      <div class="fila">${campo({ name: "street", etiqueta: "Calle", maxlength: 100, required: true })}${campo({ name: "number", etiqueta: "Número", maxlength: 10, required: true })}</div>
      <div class="fila">${campo({ name: "commune", etiqueta: "Comuna", maxlength: 60, required: true })}${campo({ name: "city", etiqueta: "Ciudad", maxlength: 60, required: true })}</div>
      ${campo({ name: "notes", etiqueta: "Indicaciones (opcional)", maxlength: 200 })}
      <p class="mensaje" id="m-dir" role="alert"></p>
      <button type="submit" class="btn btn--primario">Guardar dirección</button>
    </form>`, { ancho: "480px" });
  const form = cuerpo.querySelector("#f-dir");
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const v = valores(form);
    const errores = validar(v, {
      alias: [(x) => reglas.largo(x, "El nombre de la dirección", 1, 40)], street: [(x) => reglas.largo(x, "La calle", 2, 100)],
      number: [(x) => reglas.largo(x, "El número", 1, 10)], commune: [(x) => reglas.largo(x, "La comuna", 2, 60)], city: [(x) => reglas.largo(x, "La ciudad", 2, 60)],
    });
    if (mostrarErrores(form, errores)) return;
    await ocupado(form.querySelector("[type=submit]"), async () => {
      const body = { alias: v.alias.trim(), street: v.street.trim(), number: v.number.trim(), commune: v.commune.trim(), city: v.city.trim() };
      if (v.notes.trim()) body.notes = v.notes.trim();
      try { await api("/clients/me/addresses", { method: "POST", auth: true, body }); toast("Dirección guardada."); cerrarModal(); alGuardar(); }
      catch (e) { mensaje(cuerpo.querySelector("#m-dir"), mensajeAmigable(e), true); }
    });
  });
}
