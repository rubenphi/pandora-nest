---
trigger: always_on
---

# Regla obligatoria: Migraciones de base de datos y sincronización

Antes de crear o modificar cualquier migración en `src/database/migrations/` o script que modifique datos en SQLite/PostgreSQL:

1. **Si la migración hace `INSERT` o `UPDATE` de datos en tablas sincronizables, DEBE actualizar `updatedAt = CURRENT_TIMESTAMP`**. El sincronizador (`src/modules/sync/sync.service.ts`) consulta `e.updatedAt > since`; si no se actualiza `updatedAt`, los cambios quedan invisibles para la sincronización entre Neon y los dispositivos locales.
2. **Todo `INSERT` en entidades sincronizables DEBE incluir un `syncUuid` único (UUID v4)**.
3. **Toda migración DEBE ser idempotente y compatible con SQLite y PostgreSQL**, ya que se ejecuta en ambos motores.
4. **Prohibido borrar o sobrescribir Neon en producción**: nunca usar `sync:reset-neon` ni scripts destructivos sobre datos de otros usuarios o instituciones.
