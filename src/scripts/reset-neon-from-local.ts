import { neonConfig, Pool } from '@neondatabase/serverless';
import * as dns from 'dns';
import * as dotenv from 'dotenv';
import { isAbsolute, join } from 'path';
import { DataSource, EntityMetadata, IsNull } from 'typeorm';
import { getDataDir, isValidSqlite } from '../common/utils/paths.util';
import { entities } from '../database/entities';
import { SyncOutbox } from '../modules/sync/entities/sync-outbox.entity';
import { SyncState } from '../modules/sync/entities/sync-state.entity';
import { SYNC_ENTITY_ORDER } from '../modules/sync/sync.constants';

dns.setDefaultResultOrder('ipv4first');
// Conectar a Neon por WebSocket/HTTPS (puerto 443) evitando bloqueos en el puerto 5432
// eslint-disable-next-line @typescript-eslint/no-var-requires
neonConfig.webSocketConstructor = require('ws');
dotenv.config({ path: '.env' });

type PgClient = {
	query: (sql: string, params?: any[]) => Promise<any[]>;
};

function resolveLocalSqlitePath(): string {
	const persistentDb = join(getDataDir(), 'pandora.sqlite');
	const configuredDb = process.env.DB_DATABASE;
	let dbPath = persistentDb;

	if (configuredDb) {
		dbPath = isAbsolute(configuredDb)
			? configuredDb
			: join(process.cwd(), configuredDb);
		if (!isValidSqlite(dbPath)) {
			dbPath = persistentDb;
		}
	}

	if (!isValidSqlite(dbPath)) {
		throw new Error(`No se encontró una base SQLite válida en ${dbPath}`);
	}
	return dbPath;
}

function normalizePgValue(raw: any, colType: any): any {
	if (raw === undefined || raw === null) return null;

	const typeStr =
		typeof colType === 'function'
			? colType.name.toLowerCase()
			: String(colType || '').toLowerCase();

	if (typeStr === 'boolean' || typeStr === 'bool') {
		if (typeof raw === 'boolean') return raw;
		if (typeof raw === 'number') return raw !== 0;
		const s = String(raw).trim().toLowerCase();
		return s === '1' || s === 'true' || s === 't';
	}

	if (
		typeStr === 'datetime' ||
		typeStr === 'timestamp' ||
		typeStr === 'timestamptz' ||
		typeStr === 'date'
	) {
		if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
		const d = new Date(raw);
		return Number.isNaN(d.getTime()) ? null : d;
	}

	if (typeStr === 'json' || typeStr === 'jsonb') {
		return typeof raw === 'string' ? raw : JSON.stringify(raw);
	}

	if (typeStr === 'simple-json') {
		return typeof raw === 'string' ? raw : JSON.stringify(raw);
	}

	if (
		typeStr === 'int' ||
		typeStr === 'integer' ||
		typeStr === 'int4' ||
		typeStr === 'bigint' ||
		typeStr === 'smallint'
	) {
		if (typeof raw === 'boolean') return raw ? 1 : 0;
		const n = Number(raw);
		return Number.isFinite(n) ? Math.trunc(n) : null;
	}

	if (
		typeStr === 'float' ||
		typeStr === 'double' ||
		typeStr === 'decimal' ||
		typeStr === 'numeric' ||
		typeStr === 'real'
	) {
		const n = Number(raw);
		return Number.isFinite(n) ? n : null;
	}

	return raw;
}

async function getAllPgTableColumns(
	neonDs: PgClient,
): Promise<Map<string, Set<string>>> {
	const rows: Array<{ table_name: string; column_name: string }> =
		await neonDs.query(
			`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`,
		);
	const map = new Map<string, Set<string>>();
	for (const r of rows) {
		let set = map.get(r.table_name);
		if (!set) {
			set = new Set<string>();
			map.set(r.table_name, set);
		}
		set.add(r.column_name);
	}
	return map;
}

/**
 * Tipo real de cada columna en Neon (information_schema), con clave "tabla.columna".
 * Es la fuente de verdad: la entidad TypeORM puede declarar `float` mientras la
 * columna existente en PostgreSQL sigue siendo `integer` (esquema viejo).
 */
async function getAllPgColumnTypes(
	neonDs: PgClient,
): Promise<Map<string, string>> {
	const rows: Array<{
		table_name: string;
		column_name: string;
		data_type: string;
	}> = await neonDs.query(
		`SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'public'`,
	);
	const map = new Map<string, string>();
	for (const r of rows) {
		map.set(
			`${r.table_name}.${r.column_name}`,
			String(r.data_type || '').toLowerCase(),
		);
	}
	return map;
}

async function insertBatchResilient(
	neonDs: PgClient,
	tableName: string,
	colNamesSql: string,
	rowsParams: any[][],
): Promise<{ inserted: number; skipped: number }> {
	if (rowsParams.length === 0) return { inserted: 0, skipped: 0 };

	const runInsert = async (chunk: any[][]) => {
		const params: any[] = [];
		const rowPlaceholders: string[] = [];
		for (const rowVals of chunk) {
			const colsPlaceholders: string[] = [];
			for (const val of rowVals) {
				params.push(val);
				colsPlaceholders.push(`$${params.length}`);
			}
			rowPlaceholders.push(`(${colsPlaceholders.join(', ')})`);
		}
		const sql = `INSERT INTO "${tableName}" (${colNamesSql}) VALUES ${rowPlaceholders.join(', ')} ON CONFLICT DO NOTHING`;
		await neonDs.query(sql, params);
	};

	try {
		await runInsert(rowsParams);
		return { inserted: rowsParams.length, skipped: 0 };
	} catch (err: any) {
		const msg = String(err?.message || '');
		const isConstraint =
			err?.code === '23503' ||
			err?.code === '23505' ||
			msg.includes('violates foreign key constraint') ||
			msg.includes('violates unique constraint');
		if (!isConstraint) throw err;

		if (rowsParams.length === 1) {
			console.warn(
				`[ResetNeon] Fila huérfana/duplicada omitida en "${tableName}": ${msg}`,
			);
			return { inserted: 0, skipped: 1 };
		}

		const mid = Math.ceil(rowsParams.length / 2);
		const left = await insertBatchResilient(
			neonDs,
			tableName,
			colNamesSql,
			rowsParams.slice(0, mid),
		);
		const right = await insertBatchResilient(
			neonDs,
			tableName,
			colNamesSql,
			rowsParams.slice(mid),
		);
		return {
			inserted: left.inserted + right.inserted,
			skipped: left.skipped + right.skipped,
		};
	}
}

async function getSqliteTableColumns(
	localDs: DataSource,
	tableName: string,
): Promise<Set<string>> {
	const rows: Array<{ name: string }> = await localDs
		.query(`PRAGMA table_info("${tableName}")`)
		.catch(() => []);
	return new Set(rows.map((r) => r.name));
}

async function main() {
	if (process.env.NODE_ENV === 'production') {
		throw new Error(
			'Bloqueado: este script de desarrollo no puede ejecutarse con NODE_ENV=production.',
		);
	}

	const args = process.argv.slice(2);
	if (!args.includes('--confirm-wipe-neon')) {
		console.error(
			[
				'Uso: npm run sync:reset-neon -- --confirm-wipe-neon',
				'',
				'Este script BORRA los datos en Neon PostgreSQL (conservando el esquema y migrations)',
				'y realiza una carga masiva directa (bulk INSERT) desde el SQLite local.',
				'',
				'Requiere NEON_DATABASE_URL (o POSTGRES_URL) en .env o en el entorno.',
			].join('\n'),
		);
		process.exit(1);
	}

	const rawNeonUrl = (
		process.env.NEON_DATABASE_URL ||
		process.env.POSTGRES_URL ||
		''
	).trim();
	if (!rawNeonUrl) {
		throw new Error(
			'Falta NEON_DATABASE_URL (o POSTGRES_URL) en el archivo .env o variables de entorno.',
		);
	}
	const neonUrl = rawNeonUrl
		.replace(/([?&])channel_binding=[^&]*&?/gi, '$1')
		.replace(/[?&]$/, '');

	const sqlitePath = resolveLocalSqlitePath();
	console.log(`[ResetNeon] SQLite local: ${sqlitePath}`);

	const localDs = new DataSource({
		type: 'sqlite',
		database: sqlitePath,
		entities,
		synchronize: false,
	});

	const neonPool = new Pool({
		connectionString: neonUrl,
		connectionTimeoutMillis: 30000,
	});
	const neonDs: PgClient = {
		query: async (sql: string, params?: any[]) => {
			const res = await neonPool.query(sql, params);
			return res.rows;
		},
	};

	await localDs.initialize();
	for (let attempt = 1; attempt <= 3; attempt++) {
		try {
			await neonDs.query('SELECT 1');
			console.log(
				'[ResetNeon] Conectado a Neon vía puerto 443 (WebSocket/HTTPS).',
			);
			break;
		} catch (err: any) {
			if (attempt === 3) throw err;
			console.warn(
				`[ResetNeon] Reintentando conexión a Neon por 443 (${attempt}/3): ${err?.message || err}`,
			);
			await new Promise((r) => setTimeout(r, 2000));
		}
	}

	const startedAt = Date.now();
	try {
		const existingPgTablesRows: Array<{ tablename: string }> =
			await neonDs.query(
				`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
			);
		const existingPgTables = new Set(
			existingPgTablesRows.map((r) => r.tablename),
		);

		const orderedMetas: EntityMetadata[] = [];
		const seenTables = new Set<string>();
		for (const entityName of SYNC_ENTITY_ORDER) {
			const meta = localDs.entityMetadatas.find((m) => m.name === entityName);
			if (
				meta &&
				existingPgTables.has(meta.tableName) &&
				!seenTables.has(meta.tableName)
			) {
				orderedMetas.push(meta);
				seenTables.add(meta.tableName);
			}
		}

		const tablesToTruncate = orderedMetas.map((m) => m.tableName);
		for (const infraTable of ['sync_outbox', 'sync_state']) {
			if (existingPgTables.has(infraTable)) {
				tablesToTruncate.push(infraTable);
			}
		}

		if (tablesToTruncate.length > 0) {
			const quoted = tablesToTruncate.map((t) => `"${t}"`).join(', ');
			console.log(
				`[ResetNeon] Truncando ${tablesToTruncate.length} tablas en Neon...`,
			);
			await neonDs.query(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);
		}

		const pgColumnsByTable = await getAllPgTableColumns(neonDs);
		const pgColumnTypes = await getAllPgColumnTypes(neonDs);
		const deferredInstituteOwners: Array<{ id: number; userId: number }> = [];
		let totalRowsInserted = 0;
		let totalRowsSkipped = 0;

		for (let idx = 0; idx < orderedMetas.length; idx++) {
			const meta = orderedMetas[idx];
			const tableName = meta.tableName;
			const sqliteCols = await getSqliteTableColumns(localDs, tableName);
			if (sqliteCols.size === 0) {
				console.log(
					`[ResetNeon] (${idx + 1}/${orderedMetas.length}) ${meta.name}: tabla ausente en SQLite, omitida.`,
				);
				continue;
			}

			const pgCols = pgColumnsByTable.get(tableName) || new Set<string>();
			const activeCols = meta.columns.filter(
				(c) => sqliteCols.has(c.databaseName) && pgCols.has(c.databaseName),
			);
			if (activeCols.length === 0) continue;

			const rawRows: Record<string, any>[] = await localDs.query(
				`SELECT * FROM "${tableName}"`,
			);
			if (rawRows.length === 0) {
				continue;
			}

			const colNamesSql = activeCols
				.map((c) => `"${c.databaseName}"`)
				.join(', ');
			const maxRowsPerInsert = Math.max(
				1,
				Math.min(1500, Math.floor(55000 / activeCols.length)),
			);

			const t0 = Date.now();
			let tableInserted = 0;
			let tableSkipped = 0;
			for (let off = 0; off < rawRows.length; off += maxRowsPerInsert) {
				const slice = rawRows.slice(off, off + maxRowsPerInsert);
				const rowsParams: any[][] = [];

				for (const row of slice) {
					if (
						meta.name === 'Institute' &&
						row.userId != null &&
						row.id != null
					) {
						deferredInstituteOwners.push({
							id: Number(row.id),
							userId: Number(row.userId),
						});
					}

					const rowVals: any[] = [];

					// Obtenemos el nombre de la columna de la Primary Key para identificar la fila
					const pkCol = meta.primaryColumns[0];
					const pkName = pkCol ? pkCol.databaseName : 'id';
					const rowId = row[pkName] ?? 'DESCONOCIDO';

					for (const col of activeCols) {
						let val = row[col.databaseName];

						if (meta.name === 'Institute' && col.databaseName === 'userId') {
							val = null;
						}

						// 🔍 VALIDACIÓN CONTRA EL TIPO REAL EN NEON
						// La entidad TypeORM puede decir `float`/`decimal`, pero si la columna
						// en PostgreSQL sigue siendo integer (migrations pendientes), el
						// INSERT fallará con `invalid input syntax for type integer`.
						const typeStr =
							typeof col.type === 'function'
								? col.type.name.toLowerCase()
								: String(col.type || '').toLowerCase();
						const pgType =
							pgColumnTypes.get(`${tableName}.${col.databaseName}`) || '';
						const isPgIntType = [
							'integer',
							'int',
							'int2',
							'int4',
							'int8',
							'bigint',
							'smallint',
						].includes(pgType);

						if (isPgIntType && val !== null && val !== undefined && val !== '') {
							const numVal = Number(val);
							// Si es un número finito pero NO es un entero (ej: 2.5)
							if (Number.isFinite(numVal) && !Number.isInteger(numVal)) {
								throw new Error(
									`\n[ResetNeon] 🚨 TIPO DE COLUMNA DESALINEADO (Ejecución detenida por seguridad):\n` +
										`  • Tabla:       "${tableName}"\n` +
										`  • Columna:     "${col.databaseName}"\n` +
										`  • Tipo en Neon (PostgreSQL): ${pgType}\n` +
										`  • Tipo en la entidad TypeORM: ${typeStr || 'desconocido'}\n` +
										`  • Valor encontrado: ${val} (tipo en JS: ${typeof val})\n` +
										`  • ID de la fila (${pkName}): ${rowId}\n\n` +
										`➡️ ACCIÓN REQUERIDA: no basta con cambiar la entidad.\n` +
										`   La columna ya existe en Neon como "${pgType}"; aplica la migración\n` +
										`   que la convierte a double precision (ALTER COLUMN ... TYPE)\n` +
										`   y vuelve a ejecutar este script.`,
								);
							}
						}

						// Si pasa la validación, se normaliza de forma segura
						rowVals.push(normalizePgValue(val, col.type));
					}
					rowsParams.push(rowVals);
				}

				const res = await insertBatchResilient(
					neonDs,
					tableName,
					colNamesSql,
					rowsParams,
				);
				tableInserted += res.inserted;
				tableSkipped += res.skipped;
			}

			// Ajustar secuencia SERIAL/IDENTITY al máximo ID insertado
			const pkCol = meta.primaryColumns[0];
			if (
				pkCol &&
				pkCol.isGenerated &&
				pkCol.generationStrategy === 'increment'
			) {
				const pkName = pkCol.databaseName;
				await neonDs
					.query(
						`SELECT setval(pg_get_serial_sequence($1, $2), COALESCE((SELECT MAX("${pkName}") FROM "${tableName}"), 1), true)`,
						[`"${tableName}"`, pkName],
					)
					.catch(() => null);
			}

			totalRowsInserted += tableInserted;
			totalRowsSkipped += tableSkipped;
			const sec = ((Date.now() - t0) / 1000).toFixed(1);
			const skipNote =
				tableSkipped > 0 ? ` (${tableSkipped} huérfanos omitidos)` : '';
			console.log(
				`[ResetNeon] (${idx + 1}/${orderedMetas.length}) ${meta.name}: ${tableInserted.toLocaleString()} registros${skipNote} (${sec}s) | total: ${totalRowsInserted.toLocaleString()}`,
			);
		}

		if (deferredInstituteOwners.length > 0) {
			for (const item of deferredInstituteOwners) {
				await neonDs
					.query(`UPDATE "institute" SET "userId" = $1 WHERE "id" = $2`, [
						item.userId,
						item.id,
					])
					.catch(() => null);
			}
			console.log(
				`[ResetNeon] Enlazados ${deferredInstituteOwners.length} propietarios de instituciones.`,
			);
		}

		const now = new Date();
		const localStateRepo = localDs.getRepository(SyncState);
		const cloudStates = await localStateRepo.find({
			where: { targetType: 'cloud' },
		});
		for (const st of cloudStates) {
			st.lastPushAt = now;
			st.lastPullAt = now;
			await localStateRepo.save(st);
		}
		await localDs
			.getRepository(SyncOutbox)
			.update({ syncedAt: IsNull() }, { syncedAt: now });

		const totalSec = ((Date.now() - startedAt) / 1000).toFixed(1);
		console.log(
			`[ResetNeon] Completado en ${totalSec}s: ${totalRowsInserted.toLocaleString()} registros cargados en Neon (${totalRowsSkipped} huérfanos omitidos) y sync_state local actualizado.`,
		);
	} finally {
		await localDs.destroy().catch(() => null);
		await neonPool.end().catch(() => null);
	}
}

main().catch((err) => {
	console.error('[ResetNeon] Error:', err?.message || err);
	process.exit(1);
});
