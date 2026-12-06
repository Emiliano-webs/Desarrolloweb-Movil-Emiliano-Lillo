// Configuración del frontend. Es el ÚNICO lugar donde se define a quién llama el navegador y los datos del local.
// El navegador solo habla con el API Gateway; los microservicios no son alcanzables desde fuera de Docker.
window.APP_CONFIG = {
  apiBase: "http://localhost:8080/api",   // si cambias GATEWAY_PORT en .env, cámbialo también aquí
  negocio: {
    nombre: "Bowling Health",
    direccion: "Tu dirección aquí",
    comuna: "Providencia",
    horario: "Lunes a domingo, 12:00 a 22:00",
    coberturaKm: 3                         // radio de despacho a domicilio (informativo; el backend no valida distancia)
  }
};
