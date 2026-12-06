// Autenticación (CU1): inicio de sesión, registro de clientes (RF 5/6), verificación de correo y cierre de sesión.
import { api } from "../api.js";
import { sesion } from "../session.js";
import { mensajeAmigable } from "../errores.js";
import { reglas, validar, normalizarRun } from "../validators.js";
import { irAlInicio } from "../roles.js";
import { h, abrirModal, cerrarModal, campo, mensaje, mostrarErrores, ocupado, toast, valores } from "../ui.js";

// ---------------- Iniciar sesión ----------------
export function abrirLogin({ aviso = "", correo = "", alExito } = {}) {
  const cuerpo = abrirModal("Iniciar sesión", h`
    <form id="f-login" class="form" novalidate>
      ${campo({ name: "email", etiqueta: "Correo", tipo: "email", valor: correo, autocomplete: "email", required: true })}
      ${campo({ name: "password", etiqueta: "Contraseña", tipo: "password", autocomplete: "current-password", required: true })}
      <p class="mensaje" id="m-login" role="alert"></p>
      <button type="submit" class="btn btn--primario">Entrar</button>
    </form>
    <p class="form__alterno">¿No tienes cuenta? <button type="button" class="btn-enlace" id="ir-registro">Crear cuenta</button></p>
    <p class="form__alterno">¿Tienes un código de verificación? <button type="button" class="btn-enlace" id="ir-verificar">Verificar mi correo</button></p>
  `, { ancho: "420px" });

  const form = cuerpo.querySelector("#f-login");
  const msg = cuerpo.querySelector("#m-login");
  if (aviso) mensaje(msg, aviso);

  cuerpo.querySelector("#ir-registro").onclick = () => abrirRegistro();
  cuerpo.querySelector("#ir-verificar").onclick = () => abrirVerificacion({ email: form.elements.email.value });

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    mensaje(msg, "");
    const v = valores(form);
    const errores = validar(v, { email: [reglas.correo], password: [(x) => reglas.obligatorio(x, "La contraseña")] });
    if (mostrarErrores(form, errores)) return;

    await ocupado(form.querySelector("[type=submit]"), async () => {
      try {
        const resp = await api("/auth/login", { method: "POST", body: { email: v.email.trim().toLowerCase(), password: v.password } });
        sesion.iniciar(resp, { correo: v.email.trim().toLowerCase(), nombre: v.email.trim().toLowerCase() });
        if (resp.role === "CLIENTE") {
          try {
            const perfil = await api("/clients/me", { auth: true });
            sesion.actualizarDatos({ nombre: perfil.name, correo: perfil.email });
          } catch { /* el nombre es solo decorativo */ }
        }
        cerrarModal();
        toast("Sesión iniciada correctamente.");
        if (resp.mustChangePassword) toast("Tu contraseña es temporal. Solicita al administrador una nueva cuando esté disponible el cambio de contraseña.", "warn", 9000);
        if (alExito) alExito(resp.role); else irAlInicio(resp.role);
      } catch (e) {
        mensaje(msg, mensajeAmigable(e), true);
        if (e.code === "EMAIL_NOT_VERIFIED") abrirBotonVerificar(msg, v.email);
      }
    });
  });
}
function abrirBotonVerificar(msg, email) {
  if (msg.querySelector("button")) return;
  const b = document.createElement("button");
  b.type = "button"; b.className = "btn-enlace"; b.textContent = " Verificar ahora";
  b.onclick = () => abrirVerificacion({ email });
  msg.appendChild(b);
}

// ---------------- Registro de cliente ----------------
export function abrirRegistro() {
  const cuerpo = abrirModal("Crear cuenta", h`
    <p class="nota">Con tu cuenta podrás comprar en línea y acceder a promociones. Te enviaremos un código para verificar tu correo.</p>
    <form id="f-registro" class="form" novalidate>
      ${campo({ name: "name", etiqueta: "Nombre completo", autocomplete: "name", maxlength: 100, required: true })}
      ${campo({ name: "email", etiqueta: "Correo electrónico", tipo: "email", autocomplete: "email", required: true, ayuda: "Debe ser un correo real: ahí llegará el código de verificación." })}
      ${campo({ name: "run", etiqueta: "RUN", placeholder: "12345678-5", maxlength: 12, inputmode: "text", required: true })}
      ${campo({ name: "phone", etiqueta: "Teléfono", tipo: "tel", placeholder: "+56912345678", autocomplete: "tel", required: true })}
      ${campo({ name: "password", etiqueta: "Contraseña (mínimo 10 caracteres)", tipo: "password", autocomplete: "new-password", required: true })}
      ${campo({ name: "password2", etiqueta: "Repite la contraseña", tipo: "password", autocomplete: "new-password", required: true })}
      <p class="mensaje" id="m-reg" role="alert"></p>
      <button type="submit" class="btn btn--primario">Registrarme</button>
    </form>
    <p class="form__alterno">¿Ya tienes cuenta? <button type="button" class="btn-enlace" id="ir-login">Iniciar sesión</button></p>
  `, { ancho: "460px" });

  const form = cuerpo.querySelector("#f-registro");
  const msg = cuerpo.querySelector("#m-reg");
  cuerpo.querySelector("#ir-login").onclick = () => abrirLogin();
  // Al salir del campo RUN se muestra en formato canónico
  form.elements.run.addEventListener("blur", () => { const r = normalizarRun(form.elements.run.value); if (r) form.elements.run.value = r; });

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    mensaje(msg, "");
    const v = valores(form);
    const errores = validar(v, {
      name: [(x) => reglas.largo(x, "El nombre", 2, 100)],
      email: [reglas.correo],
      run: [reglas.run],
      phone: [reglas.telefono],
      password: [reglas.clave],
      password2: [(x, all) => (x === all.password ? "" : "Las contraseñas no coinciden.")],
    });
    if (mostrarErrores(form, errores)) return;

    await ocupado(form.querySelector("[type=submit]"), async () => {
      const email = v.email.trim().toLowerCase();
      try {
        const r = await api("/auth/register", { method: "POST", body: { email, password: v.password, name: v.name.trim(), run: v.run.trim(), phone: v.phone.trim() } });
        if (r.devToken) {
          // Solo en desarrollo (DEV_EXPOSE_TOKENS=true): el backend devuelve el código en la respuesta y se usa de inmediato.
          await api("/auth/verify-email", { method: "POST", body: { email, token: r.devToken } });
          toast("Cuenta creada y verificada (modo desarrollo). Ya puedes iniciar sesión.");
          abrirLogin({ correo: email, aviso: "Cuenta creada. Ingresa con tu correo y contraseña." });
        } else {
          // El backend responde lo mismo exista o no el correo (no revela cuentas), por eso el mensaje es genérico
          abrirVerificacion({ email, aviso: r.message });
        }
      } catch (e) {
        mensaje(msg, mensajeAmigable(e), true);
      }
    });
  });
}

// ---------------- Verificación de correo ----------------
// También la usan los clientes registrados en el local por el administrador: ahí definen su contraseña.
export function abrirVerificacion({ email = "", token = "", aviso = "" } = {}) {
  const cuerpo = abrirModal("Verificar correo", h`
    <p class="nota">Ingresa el código que enviamos a tu correo. Si te registraron en el local, define aquí tu contraseña.</p>
    <form id="f-verif" class="form" novalidate>
      ${campo({ name: "email", etiqueta: "Correo", tipo: "email", valor: email, autocomplete: "email", required: true })}
      ${campo({ name: "token", etiqueta: "Código de verificación", valor: token, autocomplete: "one-time-code", required: true })}
      ${campo({ name: "password", etiqueta: "Contraseña nueva (solo si te registraron en el local)", tipo: "password", autocomplete: "new-password", ayuda: "Mínimo 10 caracteres." })}
      <p class="mensaje" id="m-verif" role="alert"></p>
      <div class="acciones">
        <button type="submit" class="btn btn--primario">Verificar</button>
        <button type="button" class="btn btn--secundario" id="reenviar">Reenviar código</button>
      </div>
    </form>
  `, { ancho: "460px" });

  const form = cuerpo.querySelector("#f-verif");
  const msg = cuerpo.querySelector("#m-verif");
  if (aviso) mensaje(msg, aviso);

  cuerpo.querySelector("#reenviar").onclick = (ev) => ocupado(ev.currentTarget, async () => {
    const mail = form.elements.email.value.trim().toLowerCase();
    if (reglas.correo(mail)) return mensaje(msg, "Escribe primero tu correo para reenviar el código.", true);
    try {
      const r = await api("/auth/resend-verification", { method: "POST", body: { email: mail } });
      if (r.devToken) { form.elements.token.value = r.devToken; mensaje(msg, "Modo desarrollo: el código nuevo se completó automáticamente."); }
      else mensaje(msg, r.message);
    } catch (e) { mensaje(msg, mensajeAmigable(e), true); }
  });

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    mensaje(msg, "");
    const v = valores(form);
    const errores = validar(v, {
      email: [reglas.correo],
      token: [(x) => reglas.obligatorio(x, "El código"), (x) => (x.trim().length >= 20 ? "" : "El código es más largo; cópialo completo desde tu correo.")],
      password: [(x) => (!x || reglas.clave(x) === "" ? "" : reglas.clave(x))],
    });
    if (mostrarErrores(form, errores)) return;

    await ocupado(form.querySelector("[type=submit]"), async () => {
      const body = { email: v.email.trim().toLowerCase(), token: v.token.trim() };
      if (v.password) body.password = v.password;
      try {
        await api("/auth/verify-email", { method: "POST", body });
        toast("Correo verificado. Ya puedes iniciar sesión.");
        abrirLogin({ correo: body.email, aviso: "Correo verificado. Ingresa con tu contraseña." });
      } catch (e) { mensaje(msg, mensajeAmigable(e), true); }
    });
  });
}

// ---------------- Cerrar sesión ----------------
export async function cerrarSesion() {
  try {
    // El backend invalida el refresh token. El cuerpo es una función para usar el token vigente en cada intento.
    await api("/auth/logout", { method: "POST", auth: true, body: () => ({ refreshToken: sesion.refresh }) });
  } catch { /* aunque falle (p. ej. sin conexión) la sesión se cierra en este navegador */ }
  sesion.cerrar("salida");
  toast("Sesión cerrada.");
  location.hash = "#/menu";
}
