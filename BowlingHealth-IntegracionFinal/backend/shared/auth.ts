import "./env";
import "./types";
import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "./env";
import { forbidden, unauthorized } from "./errors";
import type { AuthUser, Role } from "./types";

// Registro de auditoría de la verificación de secretos (nunca se escribe el valor de un secreto ni un token)
const SVC = process.env.SERVICE_NAME ?? "backend";
const SECRET_SOURCE = () => process.env.SECRETS_SOURCE ?? "env"; // "vault" cuando los carga scripts/start-service.mjs
const audit = (cid: string | undefined, evt: string, fields: Record<string, unknown>) =>
  console.log(JSON.stringify({ ts: new Date().toISOString(), svc: SVC, cid, evt, ...fields }));

let publicKeyCache: string | null = null;
const publicKey = () =>
  (publicKeyCache ??= Buffer.from(env("JWT_PUBLIC_KEY_B64"), "base64").toString("utf8"));

// Cada servicio valida el JWT por su cuenta (defensa en profundidad, aunque exista un gateway): firma RS256, emisor y expiración
export function verifyAccessToken(token: string): AuthUser {
  const p = jwt.verify(token, publicKey(), { algorithms: ["RS256"], issuer: "clients-service" }) as jwt.JwtPayload;
  return { sub: String(p.sub), role: p.role as Role, jti: String(p.jti) };
}

export const authenticate: RequestHandler = (req, _res, next) => {
  const m = /^Bearer (.+)$/.exec(req.header("authorization") ?? "");
  if (!m) {
    audit(req.cid, "jwt_verify", { result: "REJECTED", reason: "missing_token", path: req.path });
    return next(unauthorized());
  }
  try {
    req.user = verifyAccessToken(m[1]);
    audit(req.cid, "jwt_verify", { result: "OK", alg: "RS256", key_source: SECRET_SOURCE(), role: req.user.role, path: req.path });
    next();
  } catch {
    audit(req.cid, "jwt_verify", { result: "REJECTED", reason: "invalid_or_expired", key_source: SECRET_SOURCE(), path: req.path });
    next(unauthorized("Token inválido o expirado"));
  }
};

export const requireRole =
  (...roles: Role[]): RequestHandler =>
  (req, _res, next) =>
    req.user && roles.includes(req.user.role) ? next() : next(forbidden());

// Rutas /internal/*: solo otros servicios con el token de servicio. Un JWT de usuario NO sirve aquí.
const digest = (s: string) => createHash("sha256").update(s).digest();
export const serviceAuth: RequestHandler = (req, _res, next) => {
  const given = req.header("x-service-token") ?? "";
  const path = req.originalUrl.split("?")[0];
  if (!timingSafeEqual(digest(given), digest(env("SERVICE_TOKEN")))) {
    audit(req.cid, "service_auth", { result: "REJECTED", reason: given ? "token_incorrecto" : "sin_token", secret: "SERVICE_TOKEN", secret_source: SECRET_SOURCE(), path });
    return next(unauthorized("Identidad de servicio requerida"));
  }
  audit(req.cid, "service_auth", { result: "OK", secret: "SERVICE_TOKEN", secret_source: SECRET_SOURCE(), path });
  next();
};
