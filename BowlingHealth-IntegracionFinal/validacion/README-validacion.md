# Suite de validación automatizada (Unidad 3)

Ejecuta las pruebas automatizadas del plan (`plan/plan.json`, detalle en `anexos/Anexo-Trazabilidad-y-Registros.xlsx`) **a través del API Gateway** y deja el paquete de evidencias en `evidencia/<RUN>/`.

## Instalación
Copiar las carpetas `validacion/`, `plan/` y `parches/` a la raíz del proyecto (junto a `docker-compose.yml`). Requiere Node 18+ (probada con Node 22). No tiene dependencias.

## Uso (desde la raíz del proyecto, con el sistema levantado)
```powershell
$env:ADMIN_PASSWORD = "<ADMIN_PASSWORD del .env>"
$env:PAYMENT_WEBHOOK_SECRET = "<PAYMENT_WEBHOOK_SECRET del .env>"
$env:VERSION = "<commit o etiqueta>"      # si no hay git
$env:EJECUTOR = "<tu nombre>"

node validacion/run.mjs --run RUN01                  # solo vía gateway
node validacion/run.mjs --run RUN01 --docker         # + detiene servicios (P03, P11, P21), logs por cid y SQL
node validacion/run.mjs --run RUN01 --only P04,P06   # pruebas puntuales
```
Las variables se leen del entorno y **nunca se escriben** en la evidencia. Sin `ADMIN_PASSWORD` o sin el secreto, las pruebas que las necesitan quedan **BLOQUEADAS** (no aprobadas). Sin `--docker`, P03, P11 y P21 quedan BLOQUEADAS.

## Qué produce (`evidencia/<RUN>/`)
- `<RUN>_ficha.md`: ficha de ejecución (contexto, esperado vs observado por comprobación, fuentes, cids).
- `<RUN>_<Pxx>.json`: solicitudes y respuestas depuradas de cada prueba (tokens, contraseñas y firmas enmascarados).
- `<RUN>_<Pxx>_logs.txt` (con `--docker`): líneas de cada contenedor con el mismo cid.
- `<RUN>_SETUP.json` y `<RUN>_LIMPIEZA.json`: preparación (clientes ficticios) y anulación de pedidos creados.
- `<RUN>_resultado.json` y `<RUN>_indice.csv` (sha256 por archivo).
Código de salida: 0 sin fallidas, 1 con fallidas, 2 si no pudo preparar el entorno.

## Reglas para que la evidencia sea creíble
- Una carpeta por RUN; no mezclar ni editar resultados. Conservar los RUN fallidos y los de la línea base aparte de los de la versión corregida.
- Hacer **dos RUN independientes** desde estado inicial (`docker compose down -v`, levantar, ejecutar) para los recorridos críticos.
- **No incluir `evidencia/` sin revisarla**: está en `.gitignore`; para entregarla hay que copiarla al paquete, tras revisar que no contenga credenciales.
- La suite cubre la API por el gateway. La **interfaz** (incluido responsivo) se valida con el protocolo manual de la hoja `Plan_Pruebas` del anexo (P17, P23–P32).

## Alcance y límites
- Pruebas: P01–P16, P18–P22, P28 (ver plan). Las de interfaz y de roles CAJERO/DESPACHO son manuales.
- El webhook lo firma la propia suite (doble de pasarela). La expiración natural del token (15 min) no se fuerza.
- `selftest/` contiene un gateway **simulado** que solo sirve para comprobar la lógica de la suite (`node validacion/selftest/mock-gateway.mjs --baseline` o `--patched`, y apuntar `GATEWAY_URL=http://localhost:18080/api`). **Sus resultados no son evidencia de tu sistema.**
- P06 debe FALLAR en la línea base (no hay Idempotency-Key). Tras aplicar `parches/idempotency-key` debe aprobar; registrar ambos RUN por separado.
