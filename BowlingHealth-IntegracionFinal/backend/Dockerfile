# Una sola imagen para los 5 servicios del backend; cada contenedor arranca uno con
#   node scripts/start-service.mjs <servicio>
# (el lanzador lee los secretos desde Vault antes de arrancar el servicio).
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY shared ./shared
COPY services ./services
COPY scripts/start-service.mjs ./scripts/start-service.mjs
CMD ["node", "scripts/start-service.mjs", "clients"]
