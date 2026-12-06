# Parche INC10: los límites de GraphQL no se aplicaban

**Problema (INC10):** RUN02 (P20) mostró que una consulta de 62 campos se ejecutó completa (HTTP 200 con los 31 alias) aunque el límite declarado es de 60 campos. La causa: `graphql-yoga` no tiene la opción `validationRules`, así que `queryLimits(5, 60)` (profundidad 5 y 60 campos) y la regla que desactiva la introspección en producción se ignoraban sin ningún aviso. La regla en sí (`limits.ts`) es correcta.

**Corrección:** `index.ts` registra las reglas con un plugin en el hook `onValidate`, que es la forma que soporta Yoga.

**Verificación previa (no sustituye la ejecución real):** con `graphql-yoga` 5.24.6 se comprobó que con la configuración actual la consulta de 62 campos devuelve los datos sin error (lo mismo que observó RUN02), y con el plugin se rechaza con `QUERY_TOO_COSTLY` mientras la de 10 campos sigue funcionando. El archivo compila sin errores de tipos nuevos. NO se probó con el sistema Docker.

```
Copy-Item -Recurse -Force parches\graphql-limites\backend\* backend\
docker compose up -d --build graphql
```
**Cómo validar:** repetir P20 (debe aprobar) y P18/P19 (regresión: las consultas normales deben seguir funcionando).
