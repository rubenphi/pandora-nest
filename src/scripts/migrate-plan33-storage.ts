import { createHash } from 'crypto';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'fs';
import { basename, dirname, join } from 'path';
import { DataSource } from 'typeorm';
import ormConfig from '../../ormconfig';
import { CloudStorageService } from '../common/services/cloud-storage.service';
import { getDataDir, getUploadsDir } from '../common/utils/paths.util';

type MovePlan = {
	sourceRel: string;
	destRel: string;
	instituteId: number;
	year: number | null;
	moduleName: string;
	entityName: string;
};

function formatTimestamp(d = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function walkFiles(dir: string, baseDir: string): string[] {
	if (!existsSync(dir)) return [];
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			out.push(...walkFiles(full, baseDir));
		} else if (entry.isFile()) {
			out.push(full.slice(baseDir.length + 1).replace(/\\/g, '/'));
		}
	}
	return out;
}

function normalizeUploadRef(raw: string): string {
	return String(raw || '')
		.trim()
		.replace(/\\/g, '/')
		.replace(/^\/+/, '')
		.replace(/^files\/uploads\//, '')
		.replace(/^uploads\//, '');
}

function extractUploadRefsFromText(value: string): string[] {
	if (!value || typeof value !== 'string') return [];
	const matches = value.match(/(?:\/?files\/uploads\/|\/?uploads\/)[^\s"'<>)]+/g);
	return matches ? Array.from(new Set(matches)) : [];
}

async function run() {
	const args = new Set(process.argv.slice(2));
	const execute = args.has('--execute');
	const dryRun = !execute;

	console.log(
		`[Plan 33] Iniciando migración de almacenamiento (${dryRun ? 'DRY-RUN' : 'EJECUCIÓN REAL'})...`,
	);

	const dataSource: DataSource = await ormConfig.initialize();
	const cloudStorage = new CloudStorageService();
	const uploadsDir = getUploadsDir();
	const dataDir = getDataDir();
	const stamp = formatTimestamp();
	const dbType = (process.env.DB_TYPE || 'sqlite').toLowerCase();

	const ensureManifestColumns = async () => {
		const cols: Array<{ name?: string; column_name?: string }> =
			dbType === 'sqlite'
				? await dataSource.query(`PRAGMA table_info('sync_file_manifest')`).catch(() => [])
				: await dataSource
						.query(
							`SELECT column_name FROM information_schema.columns WHERE table_name = 'sync_file_manifest'`,
						)
						.catch(() => []);
		const existing = new Set(
			cols.map((c) => String(c.name || c.column_name || '').toLowerCase()),
		);
		const alters: Array<[string, string]> = [
			['year', 'INTEGER'],
			['moduleName', 'VARCHAR(64)'],
			['entityName', 'VARCHAR(80)'],
			['entitySyncUuid', 'VARCHAR(64)'],
		];
		for (const [colName, colType] of alters) {
			if (!existing.has(colName.toLowerCase())) {
				if (dbType === 'sqlite') {
					await dataSource.query(
						`ALTER TABLE sync_file_manifest ADD COLUMN "${colName}" ${colType}`,
					);
				} else {
					await dataSource.query(
						`ALTER TABLE sync_file_manifest ADD COLUMN IF NOT EXISTS "${colName}" ${colType}`,
					);
				}
			}
		}
	};

	try {
		// ─── Paso 3.1: Respaldos previos obligatorios ──────────────────────────
		if (dbType === 'sqlite') {
			const sqlitePath = String((dataSource.options as any).database || '');
			if (sqlitePath && existsSync(sqlitePath)) {
				const backupPath = `${sqlitePath}.bak-${stamp}`;
				if (execute) {
					await dataSource.query('PRAGMA wal_checkpoint(TRUNCATE);');
					copyFileSync(sqlitePath, backupPath);
					console.log(`[Paso 3.1] Respaldo SQLite creado en: ${backupPath}`);
				} else {
					console.log(`[Paso 3.1][DRY-RUN] Se creará respaldo SQLite en: ${backupPath}`);
				}
			}
		} else {
			console.log(
				'[Paso 3.1] Entorno PostgreSQL detectado: asegúrate de contar con snapshot previo de Neon antes de usar --execute.',
			);
		}

		const localFiles = walkFiles(uploadsDir, uploadsDir);
		const informesFiles = localFiles.filter(
			(rel) => rel.startsWith('informes/') || rel.includes('/informes/'),
		);
		const gcsObjects = cloudStorage.isGcsEnabled()
			? await cloudStorage.listObjects('')
			: [];

		const inventoryPath = join(dataDir, `plan33-inventory-${stamp}.json`);
		if (execute) {
			writeFileSync(
				inventoryPath,
				JSON.stringify(
					{
						createdAt: new Date().toISOString(),
						uploadsDir,
						localCount: localFiles.length,
						informesCount: informesFiles.length,
						gcsCount: gcsObjects.length,
						localFiles,
						gcsObjects: gcsObjects.map((o) => o.relativePath),
					},
					null,
					2,
				),
			);
			console.log(`[Paso 3.1] Inventario guardado en: ${inventoryPath}`);
		} else {
			console.log(
				`[Paso 3.1][DRY-RUN] Archivos locales: ${localFiles.length} (informes obsoletos: ${informesFiles.length}), GCS: ${gcsObjects.length}`,
			);
		}

		// ─── Paso 3.2: Construcción del mapa de rutas destino desde BD ─────────
		const allStorageRels = new Set<string>([
			...localFiles.filter(
				(rel) => !rel.startsWith('informes/') && !rel.includes('/informes/'),
			),
			...gcsObjects.map((o) => o.relativePath),
		]);

		const byFilename = new Map<string, string[]>();
		for (const rel of allStorageRels) {
			const name = basename(rel);
			const list = byFilename.get(name) || [];
			list.push(rel);
			byFilename.set(name, list);
		}

		const moveBySource = new Map<string, MovePlan>();
		const refReplacementMap = new Map<string, string>();

		const registerMapping = (
			rawRef: string,
			instituteId: number,
			year: number | null,
			moduleName: string,
			entityName: string,
		) => {
			const norm = normalizeUploadRef(rawRef);
			if (!norm) return;
			const file = basename(norm);
			const targetRel = year
				? `inst_${instituteId}/${year}/${moduleName}/${file}`
				: `inst_${instituteId}/${moduleName}/${file}`;

			refReplacementMap.set(norm, targetRel);
			refReplacementMap.set(`files/uploads/${norm}`, `files/uploads/${targetRel}`);
			refReplacementMap.set(`/files/uploads/${norm}`, `/files/uploads/${targetRel}`);

			// Localizar archivo físico actual (exacto o por filename en legacy)
			const candidates = allStorageRels.has(norm)
				? [norm]
				: byFilename.get(file) || [];
			for (const src of candidates) {
				if (src === targetRel) continue;
				if (!moveBySource.has(src)) {
					moveBySource.set(src, {
						sourceRel: src,
						destRel: targetRel,
						instituteId,
						year,
						moduleName,
						entityName,
					});
				}
			}
		};

		// 1. Branding / OMR / surveys / test desde carpetas legacy en uploads/
		for (const rel of allStorageRels) {
			const m = rel.match(/^branding\/(\d+)\/(.+)$/);
			if (m) {
				const instId = Number(m[1]) || 1;
				registerMapping(rel, instId, null, 'branding', 'Institute');
				continue;
			}
			const omr = rel.match(/^OMR\/templates\/(.+)$/);
			if (omr) {
				registerMapping(rel, 1, null, 'omr_templates', 'OmrTemplate');
				continue;
			}
			const srv = rel.match(/^surveys\/([^/]+)\/(.+)$/);
			if (srv) {
				registerMapping(
					rel,
					1,
					new Date().getFullYear(),
					'surveys',
					'SurveyResponse',
				);
				continue;
			}
			const tst = rel.match(/^test\/([^/]+)\/(.+)$/);
			if (tst) {
				registerMapping(
					rel,
					1,
					new Date().getFullYear(),
					'quiz_scans',
					'QuizScan',
				);
			}
		}

		// 2. Quiz scans: resolver instituteId y year desde quizzes -> lessons
		const quizScans: Array<{
			id: number;
			quizId: number;
			imageUrl?: string;
			instituteId?: number;
			year?: number;
		}> = await dataSource
			.query(
				`SELECT qs.id, qs."quizId", qs."imageUrl",
				        COALESCE(qs."instituteId", q."instituteId", 1) AS "instituteId",
				        l."year" AS "year"
				 FROM quiz_scans qs
				 LEFT JOIN quizzes q ON q.id = qs."quizId"
				 LEFT JOIN lessons l ON l.id = q."lessonId"`,
			)
			.catch(() => []);
		for (const row of quizScans) {
			if (!row.imageUrl) continue;
			const instId = Number(row.instituteId || 1);
			const yr = Number(row.year || new Date().getFullYear());
			registerMapping(row.imageUrl, instId, yr, 'quiz_scans', 'QuizScan');
		}

		// 3. Survey responses: resolver instituteId y year desde survey_templates / survey_sessions
		const surveyRows: Array<{
			id: number;
			imageUrl?: string;
			instituteId?: number;
			createdAt?: string;
		}> = await dataSource
			.query(
				`SELECT sr.id, sr."imageUrl",
				        COALESCE(st."instituteId", 1) AS "instituteId",
				        COALESCE(ss."createdAt", sr."createdAt") AS "createdAt"
				 FROM survey_responses sr
				 LEFT JOIN survey_templates st ON st.id = sr."templateId"
				 LEFT JOIN survey_sessions ss ON ss.id = sr."sessionId"
				 WHERE sr."imageUrl" IS NOT NULL`,
			)
			.catch(() => []);
		for (const row of surveyRows) {
			if (!row.imageUrl || row.imageUrl.startsWith('data:')) continue;
			const instId = Number(row.instituteId || 1);
			const yr = row.createdAt
				? new Date(row.createdAt).getFullYear()
				: new Date().getFullYear();
			registerMapping(row.imageUrl, instId, yr, 'surveys', 'SurveyResponse');
		}

		// 4. Activity evidences: resolver instituteId y year desde activities
		const evidenceRows: Array<{
			id: number;
			pdfUrl?: string;
			instituteId?: number;
			year?: number;
		}> = await dataSource
			.query(
				`SELECT ae.id, ae."pdfUrl",
				        COALESCE(ae."instituteId", a."instituteId", 1) AS "instituteId",
				        l."year" AS "year"
				 FROM activity_evidences ae
				 LEFT JOIN activities a ON a.id = ae."activityId"
				 LEFT JOIN lessons l ON l.id = a."lessonId"
				 WHERE ae."pdfUrl" IS NOT NULL AND ae."pdfUrl" <> 'PHYSICAL'`,
			)
			.catch(() => []);
		for (const row of evidenceRows) {
			if (!row.pdfUrl) continue;
			const instId = Number(row.instituteId || 1);
			const yr = Number(row.year || new Date().getFullYear());
			registerMapping(row.pdfUrl, instId, yr, 'evidences', 'ActivityEvidence');
		}

		// 5. Questions & Materials & Users & Institutes (escaneo dinámico por entityMetadatas)
		const quote = (id: string) => `"${id}"`;
		for (const meta of dataSource.entityMetadatas) {
			if (
				meta.tableName === 'sync_outbox' ||
				meta.tableName === 'sync_state' ||
				meta.tableName === 'sync_file_manifest'
			) {
				continue;
			}
			const targetModule =
				meta.name === 'Question' || meta.name === 'Option'
					? 'questions'
					: meta.name === 'Material'
						? 'materials'
						: meta.name === 'User'
							? 'users'
							: meta.name === 'Institute'
								? 'branding'
								: null;
			if (!targetModule) continue;

			const textCols = meta.columns.filter((c) => {
				const t = String(c.type || '').toLowerCase();
				return (
					t === 'text' ||
					t === 'varchar' ||
					t === 'simple-json' ||
					t === 'json' ||
					t === 'jsonb' ||
					c.type === String
				);
			});
			if (textCols.length === 0) continue;

			const hasInst = meta.columns.some((c) => c.propertyName === 'instituteId');
			const selectCols = [
				quote('id'),
				...(hasInst ? [quote('instituteId')] : []),
				...textCols.map((c) => quote(c.databaseName)),
			].join(', ');
			const rows: Array<Record<string, any>> = await dataSource
				.query(`SELECT ${selectCols} FROM ${quote(meta.tableName)}`)
				.catch(() => []);

			for (const row of rows) {
				const instId =
					meta.name === 'Institute'
						? Number(row.id || 1)
						: Number(row.instituteId || 1);
				for (const col of textCols) {
					const val = row[col.databaseName];
					const str =
						typeof val === 'string'
							? val
							: val && typeof val === 'object'
								? JSON.stringify(val)
								: '';
					if (!str) continue;
					for (const ref of extractUploadRefsFromText(str)) {
						registerMapping(ref, instId, null, targetModule, meta.name);
					}
				}
			}
		}

		const plans = Array.from(moveBySource.values());
		console.log(
			`[Paso 3.2] Movimientos planificados: ${plans.length} archivos; informes a eliminar: ${informesFiles.length}`,
		);
		if (plans.length > 0) {
			console.log('[Paso 3.2] Muestra de movimientos (máx. 15):');
			for (const p of plans.slice(0, 15)) {
				console.log(`  - ${p.sourceRel} -> ${p.destRel}`);
			}
		}

		if (execute) {
			await ensureManifestColumns();
			// Mover archivos físicos (local y/o GCS)
			let movedCount = 0;
			for (const p of plans) {
				const moved = await cloudStorage.moveObject(p.sourceRel, p.destRel);
				if (moved) movedCount++;
			}
			// Eliminar carpeta obsoleta uploads/informes/
			const informesDir = join(uploadsDir, 'informes');
			if (existsSync(informesDir)) {
				rmSync(informesDir, { recursive: true, force: true });
			}
			console.log(`[Paso 3.2] Archivos movidos: ${movedCount}`);

			// ─── Paso 3.3: Actualización atómica en BD (sin SyncSubscriber) ──────
			let updatedRows = 0;
			await dataSource.transaction(async (manager) => {
				for (const meta of dataSource.entityMetadatas) {
					if (
						meta.tableName === 'sync_outbox' ||
						meta.tableName === 'sync_state' ||
						meta.tableName === 'sync_file_manifest'
					) {
						continue;
					}
					const textCols = meta.columns.filter((c) => {
						const t = String(c.type || '').toLowerCase();
						return (
							t === 'text' ||
							t === 'varchar' ||
							t === 'simple-json' ||
							t === 'json' ||
							t === 'jsonb' ||
							c.type === String
						);
					});
					if (textCols.length === 0) continue;

					const pkCol = meta.primaryColumns[0]?.databaseName || 'id';
					const selectCols = [
						quote(pkCol),
						...textCols.map((c) => quote(c.databaseName)),
					].join(', ');
					const rows: Array<Record<string, any>> = await manager
						.query(`SELECT ${selectCols} FROM ${quote(meta.tableName)}`)
						.catch(() => []);

					for (const row of rows) {
						const sets: string[] = [];
						const params: any[] = [];
						let idx = 1;
						for (const col of textCols) {
							const orig = row[col.databaseName];
							if (typeof orig !== 'string' || !orig.includes('uploads/')) {
								continue;
							}
							let next = orig;
							for (const [oldRef, newRef] of refReplacementMap.entries()) {
								if (next.includes(oldRef)) {
									next = next.split(oldRef).join(newRef);
								}
							}
							if (next !== orig) {
								sets.push(`${quote(col.databaseName)} = $${idx++}`);
								params.push(next);
							}
						}
						if (sets.length > 0) {
							params.push(row[pkCol]);
							await manager.query(
								`UPDATE ${quote(meta.tableName)} SET ${sets.join(', ')} WHERE ${quote(pkCol)} = $${idx}`,
								params,
							);
							updatedRows++;
						}
					}
				}

				// Actualizar sync_file_manifest (tanto los movidos en esta corrida como los ya movidos)
				for (const p of plans) {
					await manager.query(
						`UPDATE sync_file_manifest
						 SET "relativePath" = $1, "instituteId" = $2, "year" = $3, "moduleName" = $4, "entityName" = $5
						 WHERE "relativePath" = $6`,
						[
							p.destRel,
							p.instituteId,
							p.year,
							p.moduleName,
							p.entityName,
							p.sourceRel,
						],
					);
				}
				for (const [oldRef, newRef] of refReplacementMap.entries()) {
					if (oldRef.includes('files/uploads/') || oldRef.startsWith('/')) continue;
					if (oldRef === newRef) continue;
					await manager.query(
						`UPDATE sync_file_manifest
						 SET "relativePath" = $1
						 WHERE "relativePath" = $2`,
						[newRef, oldRef],
					);
				}
			});
			console.log(`[Paso 3.3] Filas actualizadas en BD: ${updatedRows}`);

			// Eliminar carpetas legacy vacías en raíz de uploads/
			for (const legacyDir of ['branding', 'OMR', 'surveys', 'test']) {
				const p = join(uploadsDir, legacyDir);
				if (existsSync(p)) {
					const remaining = walkFiles(p, p);
					if (remaining.length === 0) {
						rmSync(p, { recursive: true, force: true });
					}
				}
			}

			// Verificación final de referencias legacy en BD activa
			let legacyRefs = 0;
			for (const meta of dataSource.entityMetadatas) {
				if (
					meta.tableName === 'sync_outbox' ||
					meta.tableName === 'sync_state' ||
					meta.tableName === 'sync_file_manifest'
				) {
					continue;
				}
				const textCols = meta.columns.filter((c) => {
					const t = String(c.type || '').toLowerCase();
					return (
						t === 'text' ||
						t === 'varchar' ||
						t === 'simple-json' ||
						t === 'json' ||
						t === 'jsonb' ||
						c.type === String
					);
				});
				if (textCols.length === 0) continue;
				const hasDeletedAt = meta.columns.some((c) => c.propertyName === 'deletedAt');
				const selectCols = textCols.map((c) => quote(c.databaseName)).join(', ');
				const rows: Array<Record<string, any>> = await dataSource
					.query(
						`SELECT ${selectCols} FROM ${quote(meta.tableName)}${hasDeletedAt ? ` WHERE ${quote('deletedAt')} IS NULL` : ''}`,
					)
					.catch(() => []);
				for (const row of rows) {
					for (const val of Object.values(row)) {
						if (typeof val !== 'string') continue;
						if (
							/files\/uploads\/(?!inst_\d+\/)/.test(val) ||
							/uploads\/(branding|OMR|surveys|test)\//.test(val)
						) {
							legacyRefs++;
						}
					}
				}
			}
			console.log(`[Paso 3.3] Referencias legacy activas restantes en BD: ${legacyRefs}`);
		}

		console.log('[Plan 33] Proceso finalizado correctamente.');
	} finally {
		await dataSource.destroy().catch(() => null);
	}
}

run().catch((err) => {
	console.error('[Plan 33] Error en migración:', err);
	process.exit(1);
});
