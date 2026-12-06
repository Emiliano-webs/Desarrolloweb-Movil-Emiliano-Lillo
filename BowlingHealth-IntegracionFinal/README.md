# Bowling Health – Integración frontend–backend (Unidad 3)

Aplicación de pedidos para una tienda de bowls, wraps y ensaladas (Caso 21) con su expediente de validación. El frontend responsivo consume un backend seguro de servicios privados detrás de un API Gateway.

| Dato | Valor |
|---|---|
| Versión final evaluada | `d21f870` (etiqueta `version-final`, rama `correcciones`) |
| Línea base recibida | `613473d` (etiqueta `linea-base`) |
| Autor | Emiliano Lillo (trabajo individual) |
| Entorno de las pruebas | Windows, Docker 29.9.2, Docker Compose v5.6.1, Git 2.56.1 |

> Cualquier cambio posterior a `d21f870` es una versión nueva y no altera los resultados del informe.

## 1. Arquitectura

```
Navegador ─► frontend (nginx :5500)
Navegador ─► api-gateway (:8080) ─► auth-service ─► Vault (clave pública JWT)
                 └─ solo si el Auth Service aprueba (rol y ruta):
                    ├─► inventory ─► db-inventory
                    ├─► clients   ─► db-clients
                    ├─► orders    ─► (clients + inventory) ─► db-orders
                    ├─► payments  ─► orders ─► db-payments
                    └─► graphql   ─► orders + inventory + payments (sin BD propia)
```

- Solo `frontend` (5500) y `api-gateway` (8080) publican puertos. El resto vive en la red Docker `internal` y no es alcanzable desde el equipo anfitrión.
- Cada solicitud lleva `x-correlation-id` (`web-…` desde la interfaz). Aparece en los logs del gateway, del Auth Service y de los servicios, y en las sentencias SQL (`/* cid=… */`).
- Los secretos viven en Vault (modo desarrollo). Cada servicio lee los suyos con un token de solo lectura y una política propia.
- GraphQL se consume solo mediante `/api/graphql` en el gateway, con permisos por rol y por propiedad del recurso.
- Analítica y gRPC **no aplican** a este caso (decisión de la Unidad 2, mantenida en el informe).

### Componentes reales y dobles de prueba

| Componente | Clasificación |
|---|---|
| frontend, api-gateway, auth-service, clients, inventory, orders, payments, graphql, 4 bases PostgreSQL 16 | REAL (Docker local) |
| Vault | REAL, en modo desarrollo (memoria, sin TLS) |
| Pasarela de pago | DOBLE DE PRUEBA: el webhook lo firma la suite con HMAC-SHA256 |
| Correo de verificación | DOBLE DE PRUEBA: con `DEV_EXPOSE_TOKENS=true` el token viaja en la respuesta |

Un doble de prueba limita las conclusiones al contrato simulado; no demuestra interoperabilidad con un proveedor real.

## 2. Puesta en marcha

Requisitos: Docker Desktop abierto, Node.js 20 o superior (solo para `gen-env` y la suite) y los puertos 5500 y 8080 libres (se pueden cambiar con `FRONTEND_PORT` y `GATEWAY_PORT` en `.env`; si cambias el del gateway, cambia también `frontend/config.js`).

```powershell
node scripts/gen-env.mjs            # crea .env con secretos aleatorios; imprime el ADMIN inicial: anótalo
docker compose up -d --build        # la primera vez tarda varios minutos
docker compose ps -a                # 13 contenedores healthy o en ejecución; vault-init en "exited (0)"
```

Abre http://localhost:5500. El gateway queda en http://localhost:8080.

- **El `.env` no se entrega ni se sube a git** (está en `.gitignore`). Solo siembra los secretos en Vault. La plantilla es `.env.example`.
- **Restaurar el estado inicial:** `docker compose down -v` y volver a levantar. Es obligatorio si regeneras el `.env` (`node scripts/gen-env.mjs --force`), porque los volúmenes conservarían las contraseñas anteriores.
- **Si algo falla al arrancar:** `docker compose logs <servicio>`.

### Datos ficticios y cuentas por rol

- Semilla del backend: 8 productos, 3 promociones y el usuario ADMIN inicial.
- **ADMIN:** `admin@bowlinghealth.cl` con la contraseña que imprime `gen-env` (también está en el `.env`).
- **CLIENTE:** se registra desde la pantalla de acceso. La suite automática crea clientes `@example.com`.
- **CAJERO y DESPACHO:** los crea el ADMIN desde `#/admin/usuarios`. Las contraseñas temporales no deben quedar en ninguna evidencia.

## 3. Pantallas integradas

La interfaz usa rutas con `#`. Cada una llama al backend real a través del gateway.

| Ruta | Pantalla | Rol |
|---|---|---|
| `#/menu`, `#/promos`, `#/ayuda` | Catálogo, promociones y ayuda | Visitante y cliente |
| Acceso y registro | Registro, verificación, inicio, renovación y cierre de sesión | Visitante |
| `#/cuenta` | Datos y direcciones | Cliente |
| Carrito y pago | Crear pedido (checkout) e iniciar pago | Cliente |
| `#/pedidos`, `#/pedidos/<id>` | Mis pedidos y detalle; anulación propia | Cliente |
| `#/caja` | Caja virtual y boletas | Cajero |
| `#/despacho` | Cola de despacho | Despacho |
| `#/admin/productos` | Administrar productos | Admin |
| `#/admin/clientes` | Administrar clientes | Admin |
| `#/admin/usuarios` | Usuarios internos | Admin |
| `#/admin/anular` | Anular compra (detalle agregado por GraphQL) | Admin |
| `#/admin/reporte` | Reporte de ventas | Admin |

El pago se completa solo con el webhook firmado de la pasarela simulada: desde el frontend el pedido queda en «Pago pendiente». La suite automática firma el webhook (P09, P10).

## 4. Validación

La validación sigue la cadena **requisito → criterio de aceptación → prueba → ejecución → evidencia → conclusión**. Identificadores: R01–R17, F01–F16, CA01–CA32, P01–P32, RUN…, E-… e INC01–INC11.

### 4.1 Suite automática (22 pruebas, vía gateway)

Con el sistema levantado, desde la raíz del proyecto:

```powershell
$env:ADMIN_PASSWORD = "<ADMIN_PASSWORD del .env>"
$env:PAYMENT_WEBHOOK_SECRET = "<PAYMENT_WEBHOOK_SECRET del .env>"
$env:VERSION = "d21f870"
$env:EJECUTOR = "<tu nombre>"
node validacion/run.mjs --run RUN-Fx --docker
```

- `--docker` permite detener y reiniciar servicios (P03, P11, P21), recoger logs por correlación y consultar SQL. Sin él esas pruebas quedan BLOQUEADAS.
- Las variables se leen del entorno y nunca se escriben en la evidencia.
- La suite anula los pedidos que crea para devolver el stock.
- Para repetir una ejecución desde un estado inicial: `docker compose down -v`, levantar y volver a ejecutar.
- Detalle y opciones (`--only P04,P06`): `validacion/README-validacion.md`.
- `tests/gateway-auth.e2e.mjs` usa servicios simulados y **no acredita el sistema completo**.

### 4.2 Pruebas manuales de interfaz

P17 y P23–P32 (sesión expirada, cuenta, caja, despacho, administración, responsivo, anulación con Payments caído y clientes) se ejecutan a mano. Los pasos, datos y resultados esperados están en la hoja `Plan_Pruebas` del anexo. Registra cada intento como una ejecución nueva con ficha y evidencia.

### 4.3 Resultados de la versión final

| Concepto | Valor |
|---|---|
| Pruebas planificadas | 32 (22 automáticas y 10 manuales) |
| Aprobadas / fallidas / bloqueadas / no ejecutadas | 30 / 1 / 0 / 1 |
| Cobertura del diseño | 100 % |
| Ejecución del plan | 96,9 % |
| Aprobación observada | 96,8 % |
| Logro demostrado | 52,9 % (9 de 17 requisitos) |

Las 22 pruebas automáticas se ejecutaron dos veces independientes desde un estado inicial limpio (RUN-F1 y RUN-F2) con resultados idénticos. Esto acredita repetibilidad básica en el entorno local, no disponibilidad ni confiabilidad de producción.

### 4.4 Incidencias y pendientes abiertos

- **INC11 (abierta):** con Payments detenido, la pantalla `#/admin/anular` mostró «sin pago iniciado» y dejó habilitado Anular (P31 fallida en RUN-F3). El código de `d21f870` ya trata el caso; la hipótesis es un frontend sin reconstruir. Pendiente: reconstruirlo con `docker compose up -d --build frontend` y repetir P31 como una ejecución nueva.
- **P17 (no ejecutada):** sesión expirada en la interfaz.
- **INC03:** `frontend/api.js` y `frontend/script.js` son una versión anterior del frontend que `index.html` no carga.
- **INC06:** `/products/<valor no numérico>` sin sesión responde 401 (sin exponer datos); comportamiento aceptado.
- Estado completo en la hoja `Incidencias` del anexo.

## 5. Evidencias

- `evidencia/<RUN>/` contiene una carpeta por ejecución: ficha, resultado, JSON de solicitudes y respuestas depuradas, logs por correlación e índice con sha256 (RUN01, RUN02, RUN05, RUN06, RUN-F1, RUN-F2) y capturas manuales (RUN03, RUN-F3).
- `evidencia/RUN-F3/LEEME_renombrado.md` registra el cambio de nombre de las capturas (equivalencias con sha256).
- El índice con IDs y rutas está en la hoja `Indice_Evidencias` del anexo; la trazabilidad completa, en `Matriz_Trazabilidad`.
- Los resultados originales, incluidos los fallidos y los de la línea base, se conservan sin modificar.
- `evidencia/` está en `.gitignore`. Antes de compartirla, revisa que no contenga contraseñas, tokens, cookies ni datos reales.

## 6. Limitaciones

- Vault en **modo desarrollo**: memoria, sin TLS y token raíz fijo. Un único `SERVICE_TOKEN` se comparte entre los backends. No es una configuración de producción.
- `VAULT_KEY_TTL_MS=0`: el Auth Service consulta Vault en cada validación para que el log lo muestre.
- Entorno local único, datos pequeños y sintéticos, sin pruebas de rendimiento ni de concurrencia.
- El responsivo móvil se probó por emulación (390×844 px), no en dispositivos físicos.
- P29 y P30 se ejecutaron en `c56a20d` y no se repitieron en `d21f870`.
- Las pruebas manuales se ejecutaron una sola vez.
- La expiración natural del access token (15 min) no se fuerza en la suite.
- La autorización gruesa está en `auth-service/server.mjs` (tabla de roles por ruta); la regla fina (dueño del recurso) sigue en cada backend.

## 7. Estructura

```
frontend/        interfaz (index.html, js/main.js, js/views/*)
api-gateway/     punto de entrada público (:8080)
auth-service/    validación JWT RS256 y autorización por rol
vault/           init.sh que siembra los secretos
backend/         clients, inventory, orders, payments, graphql (+ colección Postman)
scripts/         gen-env, demo-escenarios, evidencia
validacion/      suite automática y su README
plan/plan.json   plan de pruebas legible por la suite
parches/         idempotency-key (INC01) y graphql-limites (INC10), con sus diff
tests/           gateway-auth.e2e.mjs (con simulados)
evidencia/       paquete de evidencias, anexo y informe
docker-compose.yml · .env.example
```

## 8. Documentos de la entrega

- **Informe:** `evidencia/Informe_Unidad3_Bowling_Health.docx`.
- **Anexo editable:** `evidencia/Anexo-Trazabilidad-y-Registros_COMPLETADOFinal.xlsx` (entorno, dependencias, inventario de flujos, criterios, plan de pruebas, matriz de trazabilidad, registro de ejecuciones, índice de evidencias, resultados, incidencias, limitaciones, bitácora e indicadores).
- **Historial de cambios:** `git log --oneline` y las etiquetas `linea-base` y `version-final`.

## 9. Solución de problemas

| Síntoma | Qué revisar |
|---|---|
| Las bases rechazan las contraseñas tras regenerar `.env` | `docker compose down -v` y levantar de nuevo (INC07) |
| La pantalla no refleja un cambio del frontend | `docker compose up -d --build frontend` y recarga sin caché |
| Un contenedor no queda healthy | `docker compose logs <servicio>`; confirma que 5500 y 8080 estén libres |
| La suite deja pruebas BLOQUEADAS | Define `ADMIN_PASSWORD` y `PAYMENT_WEBHOOK_SECRET` y usa `--docker` |
