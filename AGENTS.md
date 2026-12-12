# Reglas del proyecto (`pandora-nest`)

## Reglas obligatorias para migraciones y sincronización (SQLite <-> Neon PostgreSQL)

El motor de sincronización (`src/modules/sync/sync.service.ts`) es **incremental por `updatedAt`** (`e.updatedAt > lastPushAt` / `lastPullAt`) y resuelve identidad entre dispositivos mediante **`syncUuid`** (con resolución *Last-Write-Wins* y aislamiento por `instituteId`).

Por lo tanto, **ninguna migración (`src/database/migrations/*.ts`) ni script de datos puede saltarse estas reglas**:

1. **Actualizar `updatedAt` en todo cambio de datos:**
   - Cualquier `INSERT` o `UPDATE` de datos dentro de una migración sobre tablas sincronizables **debe** establecer explícitamente `updatedAt = CURRENT_TIMESTAMP` (compatible con SQLite y PostgreSQL).
   - Sin actualizar `updatedAt`, la sincronización incremental asumirá que los registros ya están al día y **no** los propagará entre Neon y los dispositivos locales.
2. **Garantizar `syncUuid` en filas nuevas:**
   - Todo `INSERT` en una migración sobre entidades sincronizables debe generar un `syncUuid` único (UUID v4) para evitar colisiones o registros ignorados al sincronizar.
3. **Compatibilidad e idempotencia dual (SQLite + PostgreSQL):**
   - Las migraciones se ejecutan tanto en Neon (PostgreSQL) como en el SQLite local de cada dispositivo al iniciar. Deben ser idempotentes y válidas en ambos motores.
4. **Protección de datos en producción:**
   - **Nunca** truncar, borrar ni sobrescribir Neon PostgreSQL con una base local cuando existan datos de otros usuarios o instituciones.
   - El script `npm run sync:reset-neon -- --confirm-wipe-neon` (`src/scripts/reset-neon-from-local.ts`) es **exclusivo de desarrollo** y está bloqueado con `NODE_ENV=production`.
   - En producción, cualquier corrección o backfill debe hacerse mediante migraciones idempotentes que actualicen `updatedAt` (y `syncUuid` si aplica) o mediante reconciliación no destructiva por `instituteId`.
