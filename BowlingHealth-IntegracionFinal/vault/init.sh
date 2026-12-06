#!/bin/sh
# Carga los secretos en HashiCorp Vault (modo dev) y crea un token de SOLO LECTURA por servicio.
# Se ejecuta una vez en el contenedor "vault-init" cada vez que se levanta el sistema.
set -eu
export VAULT_ADDR="${VAULT_ADDR:-http://vault:8200}"

echo "[vault-init] esperando a Vault..."
until vault status >/dev/null 2>&1; do sleep 1; done

# Auditoría: Vault registra en su propia salida cada lectura de secretos (quién, qué ruta, cuándo; los valores van con hash)
vault audit enable file file_path=stdout >/dev/null 2>&1 || true

echo "[vault-init] cargando secretos (los valores no se muestran)..."
vault kv put -mount=secret common \
  SERVICE_TOKEN="$SERVICE_TOKEN" \
  JWT_PUBLIC_KEY_B64="$JWT_PUBLIC_KEY_B64" >/dev/null
vault kv put -mount=secret clients \
  JWT_PRIVATE_KEY_B64="$JWT_PRIVATE_KEY_B64" \
  RUN_AES_KEY_B64="$RUN_AES_KEY_B64" \
  RUN_BLINDINDEX_KEY_B64="$RUN_BLINDINDEX_KEY_B64" \
  ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  CLIENTS_DB_PASSWORD="$CLIENTS_DB_PASSWORD" >/dev/null
vault kv put -mount=secret inventory INVENTORY_DB_PASSWORD="$INVENTORY_DB_PASSWORD" >/dev/null
vault kv put -mount=secret orders ORDERS_DB_PASSWORD="$ORDERS_DB_PASSWORD" >/dev/null
vault kv put -mount=secret payments \
  PAYMENTS_DB_PASSWORD="$PAYMENTS_DB_PASSWORD" \
  PAYMENT_WEBHOOK_SECRET="$PAYMENT_WEBHOOK_SECRET" >/dev/null

# Mínimo privilegio: cada servicio solo puede LEER su ruta y la común. Ningún otro acceso.
policy() {
  name="$1"; shift
  for p in "$@"; do
    printf 'path "secret/data/%s" {\n  capabilities = ["read"]\n}\n' "$p"
  done | vault policy write "$name" - >/dev/null
}
policy auth-service common
policy clients common clients
policy inventory common inventory
policy orders common orders
policy payments common payments
policy graphql common

for s in auth-service clients inventory orders payments graphql; do
  vault token create -policy="$s" -period=720h -display-name="$s" -field=token > "/vault-tokens/$s"
  chmod 644 "/vault-tokens/$s"
done

echo "[vault-init] listo: secretos cargados y un token por servicio (políticas de solo lectura)."
