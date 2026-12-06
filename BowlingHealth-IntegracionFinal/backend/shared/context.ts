import { AsyncLocalStorage } from "node:async_hooks";

// Contexto de cada petición HTTP: permite que las capas inferiores (base de datos) conozcan el
// identificador de correlación sin tener que pasarlo como parámetro por todas las funciones.
export const cidStorage = new AsyncLocalStorage<{ cid: string; svc: string }>();
export const currentCid = (): string | undefined => cidStorage.getStore()?.cid;
