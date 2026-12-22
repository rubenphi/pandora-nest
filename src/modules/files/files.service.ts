import {
	Injectable,
	BadRequestException,
	NotFoundException,
	Optional,
	StreamableFile,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { DataSource } from 'typeorm';
import { SyncFileManifest } from '../sync/entities/sync-file-manifest.entity';
import { CloudStorageService } from '../../common/services/cloud-storage.service';
import { MulterModuleOptions } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname, join, basename, dirname, normalize } from 'path';
import { unlink } from 'fs/promises';
import {
	existsSync,
	mkdirSync,
	writeFileSync,
	readFileSync,
	unlinkSync,
	renameSync,
	createReadStream,
	readdirSync,
	statSync,
} from 'fs';
import { Response } from 'express';
import {
	getUploadsDir,
	getInstituteUploadsDir,
	getStructuredUploadsDir,
	getDataDir,
} from '../../common/utils/paths.util';

const MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB solo para videos
const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.avi', '.m4v']);
export type UploadModuleName = 'materials' | 'questions' | 'users';
const ALLOWED_UPLOAD_MODULES = new Set<UploadModuleName>([
	'materials',
	'questions',
	'users',
]);

@Injectable()
export class FilesService {
	private readonly inFlightOnDemand = new Map<string, Promise<boolean>>();

	constructor(
		@Optional() @InjectDataSource() private readonly dataSource?: DataSource,
		@Optional() private readonly cloudStorage?: CloudStorageService,
	) {}

	/**
	 * Descarga un archivo puntual bajo demanda desde el servidor LAN o Nube configurado
	 * cuando no existe localmente en el dispositivo, evitando descargas duplicadas simultáneas.
	 */
	public async ensureLocalFileOnDemand(relPath: string): Promise<boolean> {
		const safeRel = normalize(relPath || '')
			.replace(/^(\.\.(\/|\\|$))+/, '')
			.replace(/\\/g, '/')
			.replace(/^\/+/, '');
		if (!safeRel || safeRel.startsWith('informes/')) return false;

		const localPath = join(this.getUploadDir(), safeRel);
		if (existsSync(localPath)) return true;

		const dbType = (process.env.DB_TYPE || 'sqlite').toLowerCase();
		if (dbType !== 'sqlite' || this.isGcsEnabled()) {
			return false;
		}

		const existingPromise = this.inFlightOnDemand.get(safeRel);
		if (existingPromise) {
			return existingPromise;
		}

		const job = (async () => {
			try {
				const candidateUrls: string[] = [];
				if (this.dataSource) {
					const states: Array<{ targetUrl?: string }> = await this.dataSource
						.query('SELECT targetUrl FROM sync_state WHERE targetUrl IS NOT NULL ORDER BY lastPullAt DESC, id DESC')
						.catch(() => []);
					for (const s of states) {
						const clean = String(s?.targetUrl || '').trim().replace(/\/+$/, '');
						if (clean && !candidateUrls.includes(clean)) {
							candidateUrls.push(clean);
						}
					}
				}
				const defaultCloud = (
					process.env.CLOUD_SYNC_URL ||
					'https://pandora-backend-1020590110632.us-central1.run.app'
				)
					.trim()
					.replace(/\/+$/, '');
				if (defaultCloud && !candidateUrls.includes(defaultCloud)) {
					candidateUrls.push(defaultCloud);
				}

				for (const targetUrl of candidateUrls) {
					try {
						const resp = await fetch(
							`${targetUrl}/files/uploads/${encodeURI(safeRel)}`,
							{ signal: AbortSignal.timeout(15000) },
						);
						if (!resp.ok) continue;
						const buf = Buffer.from(await resp.arrayBuffer());
						const dir = dirname(localPath);
						if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
						writeFileSync(localPath, buf);
						if (this.dataSource) {
							const sha256 = createHash('sha256').update(buf).digest('hex');
							const repo = this.dataSource.getRepository(SyncFileManifest);
							const existing = await repo.findOne({ where: { sha256 } }).catch(() => null);
							if (existing) {
								await repo.update(existing.id, { uploadedToTarget: true }).catch(() => null);
							} else {
								await repo
									.save(
										repo.create({
											sha256,
											relativePath: safeRel,
											filename: basename(safeRel),
											mimeType: 'application/octet-stream',
											size: buf.length,
											uploadedToTarget: true,
										}),
									)
									.catch(() => null);
							}
						}
						return true;
					} catch (_) {
						// Intentar siguiente destino si el actual no responde
					}
				}
				return false;
			} finally {
				this.inFlightOnDemand.delete(safeRel);
			}
		})();

		this.inFlightOnDemand.set(safeRel, job);
		return job;
	}

	public isGcsEnabled(): boolean {
		return Boolean(this.cloudStorage?.isGcsEnabled());
	}

	public async existsInStorage(relativePath: string): Promise<boolean> {
		if (this.cloudStorage) {
			return this.cloudStorage.exists(relativePath);
		}
		return existsSync(join(this.getUploadDir(), relativePath));
	}

	public getStorageReadStream(relativePath: string) {
		if (this.cloudStorage) {
			return this.cloudStorage.getReadStream(relativePath);
		}
		return createReadStream(join(this.getUploadDir(), relativePath));
	}

	getUploadDir(): string {
		return getUploadsDir();
	}

	private isVideoFile(file: Express.Multer.File): boolean {
		const ext = extname(file.originalname || file.filename || '').toLowerCase();
		const mime = String(file.mimetype || '').toLowerCase();
		return VIDEO_EXTS.has(ext) || mime.startsWith('video/');
	}

	/**
	 * Aplica límite de tamaño únicamente a videos (25 MB).
	 * No impone límites a PDFs, imágenes ni documentos.
	 */
	validateVideoSize(file: Express.Multer.File): void {
		if (!file) return;
		if (!this.isVideoFile(file)) return;

		const size =
			typeof file.size === 'number'
				? file.size
				: file.path && existsSync(file.path)
					? statSync(file.path).size
					: 0;

		if (size > MAX_VIDEO_BYTES) {
			if (file.path && existsSync(file.path)) {
				try {
					unlinkSync(file.path);
				} catch (_) {}
			}
			throw new BadRequestException(
				'El video supera el límite de 25 MB. Comprímelo antes de subirlo para que pueda reproducirse sin internet sin saturar el almacenamiento.',
			);
		}
	}

	public resolveUploadModule(moduleName?: string | null): UploadModuleName {
		if (!moduleName || !String(moduleName).trim()) {
			return 'materials';
		}
		const normalized = String(moduleName).trim().toLowerCase() as UploadModuleName;
		if (!ALLOWED_UPLOAD_MODULES.has(normalized)) {
			throw new BadRequestException(
				'Módulo de carga inválido. Permitidos: materials, questions, users.',
			);
		}
		return normalized;
	}

	public async findManifestRelativePathByFilename(
		filename: string,
		instituteId?: number | null,
	): Promise<string | null> {
		if (!this.dataSource || !filename) return null;
		try {
			const repo = this.dataSource.getRepository(SyncFileManifest);
			const safeName = basename(filename);
			const where = instituteId
				? { filename: safeName, instituteId: Number(instituteId) }
				: { filename: safeName };
			const found = await repo.findOne({ where });
			return found?.relativePath || null;
		} catch (_) {
			return null;
		}
	}

	public async registerFileManifest(params: {
		instituteId?: number | null;
		sha256: string;
		relativePath: string;
		filename: string;
		mimeType?: string | null;
		size: number;
		year?: number | null;
		moduleName?: string | null;
		entityName?: string | null;
		entitySyncUuid?: string | null;
	}): Promise<void> {
		if (!this.dataSource) return;
		try {
			const repo = this.dataSource.getRepository(SyncFileManifest);
			const existing = await repo.findOne({ where: { sha256: params.sha256 } });
			if (existing) {
				existing.relativePath = params.relativePath;
				existing.filename = params.filename;
				if (params.instituteId && !existing.instituteId) {
					existing.instituteId = Number(params.instituteId);
				}
				if (params.year !== undefined && params.year !== null) {
					existing.year = Number(params.year);
				}
				if (params.moduleName) {
					existing.moduleName = params.moduleName;
				}
				if (params.entityName) {
					existing.entityName = params.entityName;
				}
				if (params.entitySyncUuid) {
					existing.entitySyncUuid = params.entitySyncUuid;
				}
				await repo.save(existing);
				return;
			}
			await repo.save(
				repo.create({
					instituteId: params.instituteId ? Number(params.instituteId) : null,
					sha256: params.sha256,
					relativePath: params.relativePath,
					filename: params.filename,
					mimeType: params.mimeType || 'application/octet-stream',
					size: params.size,
					year: params.year ?? null,
					moduleName: params.moduleName ?? null,
					entityName: params.entityName ?? null,
					entitySyncUuid: params.entitySyncUuid ?? null,
					uploadedToTarget: false,
				}),
			);
		} catch (_) {}
	}

	private async resolveQuizContext(
		quizId: string,
	): Promise<{ instituteId: number | null; year: number | null }> {
		if (!this.dataSource || !quizId || Number.isNaN(Number(quizId))) {
			return { instituteId: null, year: null };
		}
		try {
			const rows: Array<{ instituteId?: number; year?: number }> =
				await this.dataSource.query(
					`SELECT q."instituteId" AS "instituteId", l."year" AS "year"
					 FROM quizzes q
					 LEFT JOIN lessons l ON l.id = q."lessonId"
					 WHERE q.id = $1
					 LIMIT 1`,
					[Number(quizId)],
				);
			if (rows && rows[0]) {
				return {
					instituteId: rows[0].instituteId ? Number(rows[0].instituteId) : null,
					year: rows[0].year ? Number(rows[0].year) : null,
				};
			}
		} catch (_) {}
		return { instituteId: null, year: null };
	}

	/**
	 * Valida tamaño si es video y deduplica el archivo por sha256 usando sync_file_manifest,
	 * aislado por institución (uploads/inst_<instituteId>/<module>/).
	 */
	async processUploadedFile(
		file: Express.Multer.File,
		instituteId?: number | null,
		options?: {
			module?: string | null;
			year?: number | null;
			entityName?: string | null;
			entitySyncUuid?: string | null;
		},
	): Promise<{ filename: string; url: string; deduplicated: boolean }> {
		if (!file) {
			throw new BadRequestException('Archivo no recibido.');
		}
		this.validateVideoSize(file);

		const targetModule = this.resolveUploadModule(options?.module);
		const instId = instituteId ? Number(instituteId) : 1;
		const relPath = `inst_${instId}/${targetModule}/${file.filename}`;
		const sourcePath =
			file.path || join(getInstituteUploadsDir(instId), file.filename);
		const targetDir = getStructuredUploadsDir({
			instituteId: instId,
			moduleName: targetModule,
		});
		const targetPath = join(targetDir, file.filename);

		if (!existsSync(sourcePath) && !file.buffer) {
			return {
				filename: file.filename,
				url: `files/uploads/${relPath}`,
				deduplicated: false,
			};
		}

		try {
			const buf = file.buffer || readFileSync(sourcePath);
			const sha256 = createHash('sha256').update(buf).digest('hex');

			if (this.dataSource) {
				const manifestRepo = this.dataSource.getRepository(SyncFileManifest);
				const existing = await manifestRepo.findOne({
					where: { sha256, instituteId: instId },
				});
				if (existing && existing.relativePath) {
					const existingExists = this.cloudStorage
						? await this.cloudStorage.exists(existing.relativePath)
						: existsSync(join(this.getUploadDir(), existing.relativePath));
					if (existingExists && existing.relativePath !== relPath) {
						if (existsSync(sourcePath)) {
							try {
								unlinkSync(sourcePath);
							} catch (_) {}
						}
						const existingName = basename(existing.relativePath);
						return {
							filename: existingName,
							url: `files/uploads/${existing.relativePath.replace(/\\/g, '/')}`,
							deduplicated: true,
						};
					}
				}
			}

			if (this.cloudStorage?.isGcsEnabled()) {
				await this.cloudStorage.uploadBuffer(
					relPath,
					buf,
					file.mimetype || 'application/octet-stream',
				);
				if (existsSync(sourcePath)) {
					try {
						unlinkSync(sourcePath);
					} catch (_) {}
				}
			} else if (sourcePath !== targetPath) {
				if (existsSync(sourcePath)) {
					try {
						renameSync(sourcePath, targetPath);
					} catch (_) {
						writeFileSync(targetPath, buf);
						try {
							unlinkSync(sourcePath);
						} catch (_) {}
					}
				} else {
					writeFileSync(targetPath, buf);
				}
			}

			await this.registerFileManifest({
				instituteId: instId,
				sha256,
				relativePath: relPath,
				filename: file.filename,
				mimeType: file.mimetype || 'application/octet-stream',
				size: buf.length,
				year: options?.year ?? null,
				moduleName: targetModule,
				entityName: options?.entityName ?? null,
				entitySyncUuid: options?.entitySyncUuid ?? null,
			});
		} catch (_) {}

		return {
			filename: file.filename,
			url: `files/uploads/${relPath}`,
			deduplicated: false,
		};
	}

	async saveBase64File(params: {
		base64: string;
		mimeType?: string;
		fileName?: string;
		module?: string | null;
		instituteId?: number | null;
	}): Promise<{ filename: string; url: string; deduplicated: boolean }> {
		const rawBase64 = String(params.base64 || '')
			.replace(/^data:[^;]+;base64,/i, '')
			.trim();
		if (!rawBase64) {
			throw new BadRequestException('Imagen base64 no recibida.');
		}
		const buf = Buffer.from(rawBase64, 'base64');
		if (!buf.length) {
			throw new BadRequestException('La imagen base64 está vacía.');
		}

		const mimeType = params.mimeType || 'image/png';
		const extFromName = params.fileName ? extname(params.fileName) : '';
		const extFromMime = mimeType.includes('jpeg') || mimeType.includes('jpg')
			? '.jpg'
			: mimeType.includes('webp')
				? '.webp'
				: '.png';
		const ext = extFromName || extFromMime;
		const randomName = Array(32)
			.fill(null)
			.map(() => Math.round(Math.random() * 16).toString(16))
			.join('');
		const filename = `${randomName}${ext}`;
		const targetModule = this.resolveUploadModule(params.module);
		const instId = params.instituteId ? Number(params.instituteId) : 1;
		const relPath = `inst_${instId}/${targetModule}/${filename}`;
		const targetDir = getStructuredUploadsDir({
			instituteId: instId,
			moduleName: targetModule,
		});
		const targetPath = join(targetDir, filename);

		const sha256 = createHash('sha256').update(buf).digest('hex');
		if (this.dataSource) {
			try {
				const manifestRepo = this.dataSource.getRepository(SyncFileManifest);
				const existing = await manifestRepo.findOne({
					where: { sha256, instituteId: instId },
				});
				if (existing && existing.relativePath) {
					const existingExists = this.cloudStorage?.isGcsEnabled()
						? await this.cloudStorage.exists(existing.relativePath)
						: existsSync(join(this.getUploadDir(), existing.relativePath));
					if (existingExists) {
						return {
							filename: basename(existing.relativePath),
							url: `files/uploads/${existing.relativePath.replace(/\\/g, '/')}`,
							deduplicated: true,
						};
					}
				}
			} catch (_) {}
		}

		if (this.cloudStorage?.isGcsEnabled()) {
			await this.cloudStorage.uploadBuffer(relPath, buf, mimeType);
		} else {
			writeFileSync(targetPath, buf);
		}

		try {
			await this.registerFileManifest({
				instituteId: instId,
				sha256,
				relativePath: relPath,
				filename,
				mimeType,
				size: buf.length,
				moduleName: targetModule,
			});
		} catch (_) {}

		return {
			filename,
			url: `files/uploads/${relPath}`,
			deduplicated: false,
		};
	}

	createMulterOptions(): MulterModuleOptions {
		return {
			storage: diskStorage({
				destination: (req: any, file, cb) => {
					const instId = req?.user?.institute?.id || null;
					cb(null, getInstituteUploadsDir(instId));
				},
				filename: (req, file, cb) => {
					const randomName = Array(32)
						.fill(null)
						.map(() => Math.round(Math.random() * 16).toString(16))
						.join('');
					cb(null, `${randomName}${extname(file.originalname)}`);
				},
			}),
		};
	}

	getUploadedFileUrl(filename: string, instituteId?: number | null): string {
		if (instituteId) {
			return `files/uploads/inst_${Number(instituteId)}/${filename}`;
		}
		return `files/uploads/${filename}`;
	}

	async deleteFile(filename: string, instituteId?: number | null): Promise<void> {
		if (this.cloudStorage?.isGcsEnabled()) {
			const rel = instituteId
				? `inst_${Number(instituteId)}/${basename(filename)}`
				: basename(filename);
			await this.cloudStorage.deleteObject(rel);
			return;
		}
		const candidates = instituteId
			? [
					join(getInstituteUploadsDir(instituteId), basename(filename)),
					join(this.getUploadDir(), basename(filename)),
				]
			: [join(this.getUploadDir(), basename(filename))];

		for (const filePath of candidates) {
			if (existsSync(filePath)) {
				try {
					await unlink(filePath);
					return;
				} catch (error) {
					console.error(`Error deleting file ${filename}:`, error);
				}
			}
		}
	}

	deleteTestScan(quizId: string, filename: string): void {
		if (!quizId || !filename) return;
		const safeFilename = basename(filename);
		const dirs = [
			join(this.getUploadDir(), 'test', quizId),
			join(process.cwd(), 'uploads', 'test', quizId),
		];
		for (const dir of dirs) {
			const p = join(dir, safeFilename);
			if (existsSync(p)) {
				try {
					unlinkSync(p);
				} catch (_) {}
			}
		}
	}

	deleteStudentScans(
		quizId: string,
		studentIdentifier: string,
		section?: number | string,
	): void {
		if (!quizId || !studentIdentifier) return;
		const secNum =
			section !== undefined && section !== null && section !== ''
				? String(section)
				: null;
		const exactSecPrefix =
			secNum !== null ? `${studentIdentifier}_sec${secNum}_` : null;
		const anySecPrefix = `${studentIdentifier}_`;

		const dirs = [
			join(this.getUploadDir(), 'test', quizId),
			join(process.cwd(), 'uploads', 'test', quizId),
		];
		for (const dir of dirs) {
			if (existsSync(dir)) {
				try {
					const files = readdirSync(dir);
					for (const file of files) {
						if (!file.startsWith(anySecPrefix)) continue;

						let matches = false;
						if (exactSecPrefix) {
							// Coincide exactamente con la sección actual (e.g. "EST123_sec1_...")
							if (file.startsWith(exactSecPrefix)) {
								matches = true;
							} else if (secNum === '1') {
								// Compatibilidad con archivos antiguos de sección 1 que no incluían el tag _sec (e.g. "EST123_1732190000.png")
								const legacySec1Pattern = new RegExp(
									`^${studentIdentifier}_\\d+\\.png$`,
								);
								if (legacySec1Pattern.test(file)) {
									matches = true;
								}
							}
						} else {
							// Si no se especificó sección, borrar todos los escaneos de este estudiante en este quiz
							matches = true;
						}

						if (matches) {
							try {
								unlinkSync(join(dir, file));
							} catch (_) {}
						}
					}
				} catch (_) {}
			}
		}
	}

	async saveTestScan(
		quizId: string,
		file?: Express.Multer.File,
		body?: any,
		options?: { instituteId?: number | null; year?: number | null },
	): Promise<{ filename: string; url: string; path: string }> {
		const safeQuiz = String(quizId || '').replace(/[^a-zA-Z0-9_-]/g, '');
		const ctx = await this.resolveQuizContext(safeQuiz);
		const instId = Number(
			options?.instituteId || body?.instituteId || ctx.instituteId || 1,
		);
		const year = Number(
			options?.year || body?.year || ctx.year || new Date().getFullYear(),
		);

		const studentCode = body?.studentCode || body?.studentId || 'scan';
		const section = body?.section ? `_sec${body.section}` : '';

		// Si es un escaneo de un estudiante específico, borrar cualquier escaneo previo de ese estudiante y sección
		if (studentCode !== 'scan') {
			this.deleteStudentScans(quizId, String(studentCode), body?.section);
		}
		if (body?.studentId && String(body?.studentId) !== String(studentCode)) {
			this.deleteStudentScans(quizId, String(body.studentId), body?.section);
		}

		let buffer: Buffer | null = null;
		if (file && file.buffer) {
			buffer = file.buffer;
		} else if (file && file.path && existsSync(file.path)) {
			buffer = readFileSync(file.path);
			try {
				unlinkSync(file.path);
			} catch (_) {}
		} else if (body?.image && typeof body.image === 'string') {
			const base64Data = body.image.replace(/^data:image\/\w+;base64,/, '');
			buffer = Buffer.from(base64Data, 'base64');
		}

		if (!buffer) {
			throw new BadRequestException(
				'No se proporcionó ninguna imagen válida (file o base64).',
			);
		}

		const sha256 = createHash('sha256').update(buffer).digest('hex');
		const shortHash = sha256.slice(0, 8);
		const filename = `quiz${safeQuiz}_stu${studentCode}${section}_${Date.now()}_${shortHash}.png`;
		const relPath = `inst_${instId}/${year}/quiz_scans/${filename}`;

		if (this.cloudStorage?.isGcsEnabled()) {
			await this.cloudStorage.uploadBuffer(relPath, buffer, 'image/png');
		} else {
			const targetDir = getStructuredUploadsDir({
				instituteId: instId,
				year,
				moduleName: 'quiz_scans',
			});
			writeFileSync(join(targetDir, filename), buffer);
		}

		await this.registerFileManifest({
			instituteId: instId,
			sha256,
			relativePath: relPath,
			filename,
			mimeType: 'image/png',
			size: buffer.length,
			year,
			moduleName: 'quiz_scans',
			entityName: 'QuizScan',
		});

		const relativeUrl = `files/uploads/${relPath}`;
		return {
			filename,
			url: relativeUrl,
			path: `uploads/${relPath}`,
		};
	}

	async saveSurveyScan(
		scopeId: string | number,
		base64Image: string,
		code?: string,
		options?: { instituteId?: number | null; year?: number | null },
	): Promise<{ filename: string; url: string; path: string }> {
		const instId = Number(options?.instituteId || 1);
		const year = Number(options?.year || new Date().getFullYear());
		const safeScope = String(scopeId || 'general').replace(/[^a-zA-Z0-9_-]/g, '');
		const safeCode = code
			? String(code).replace(/[^a-zA-Z0-9_-]/g, '')
			: 'scan';

		const base64Data = base64Image.replace(/^data:image\/\w+;base64,/, '');
		const buffer = Buffer.from(base64Data, 'base64');
		const sha256 = createHash('sha256').update(buffer).digest('hex');
		const shortHash = sha256.slice(0, 8);
		const filename = `srv${safeScope}_${safeCode}_${Date.now()}_${shortHash}.png`;
		const relPath = `inst_${instId}/${year}/surveys/${filename}`;

		if (this.cloudStorage?.isGcsEnabled()) {
			await this.cloudStorage.uploadBuffer(relPath, buffer, 'image/png');
		} else {
			const targetDir = getStructuredUploadsDir({
				instituteId: instId,
				year,
				moduleName: 'surveys',
			});
			writeFileSync(join(targetDir, filename), buffer);
		}

		await this.registerFileManifest({
			instituteId: instId,
			sha256,
			relativePath: relPath,
			filename,
			mimeType: 'image/png',
			size: buffer.length,
			year,
			moduleName: 'surveys',
			entityName: 'SurveyResponse',
		});

		return {
			filename,
			url: `files/uploads/${relPath}`,
			path: `uploads/${relPath}`,
		};
	}

	getSurveyScanStream(
		scopeId: string,
		name: string,
		res: Response,
	): StreamableFile {
		const filePath = join(this.getUploadDir(), 'surveys', scopeId, name);
		if (existsSync(filePath)) {
			res.set({
				'Content-Type': 'image/png',
				'Content-Disposition': `inline; filename="${name}"`,
			});
			const fileStream = createReadStream(filePath);
			return new StreamableFile(fileStream);
		}

		const fallbackPath = join(
			process.cwd(),
			'uploads',
			'surveys',
			scopeId,
			name,
		);
		if (existsSync(fallbackPath)) {
			res.set({
				'Content-Type': 'image/png',
				'Content-Disposition': `inline; filename="${name}"`,
			});
			const fileStream = createReadStream(fallbackPath);
			return new StreamableFile(fileStream);
		}

		throw new NotFoundException(
			`El archivo ${name} no existe para la encuesta ${scopeId}`,
		);
	}

	getTestScanStream(
		quizId: string,
		name: string,
		res: Response,
	): StreamableFile {
		const filePath = join(this.getUploadDir(), 'test', quizId, name);
		if (existsSync(filePath)) {
			res.set({
				'Content-Type': 'image/png',
				'Content-Disposition': `inline; filename="${name}"`,
			});
			const fileStream = createReadStream(filePath);
			return new StreamableFile(fileStream);
		}

		const fallbackPath = join(process.cwd(), 'uploads', 'test', quizId, name);
		if (existsSync(fallbackPath)) {
			res.set({
				'Content-Type': 'image/png',
				'Content-Disposition': `inline; filename="${name}"`,
			});
			const fileStream = createReadStream(fallbackPath);
			return new StreamableFile(fileStream);
		}

		throw new NotFoundException(
			`El archivo ${name} no existe para el cuestionario ${quizId}`,
		);
	}

	async saveOmrTemplateBackground(
		identifier: string,
		dataOrBuffer: string | Buffer,
		originalName?: string,
		instituteId?: number | null,
	): Promise<{ filename: string; url: string; path: string }> {
		const instId = instituteId ? Number(instituteId) : 1;
		const safeId = identifier
			? String(identifier).replace(/[^a-zA-Z0-9_-]/g, '')
			: 'template';
		const ext = originalName
			? extname(originalName).toLowerCase() || '.jpg'
			: '.jpg';

		let buffer: Buffer;
		if (Buffer.isBuffer(dataOrBuffer)) {
			buffer = dataOrBuffer;
		} else {
			const cleanBase64 = String(dataOrBuffer).replace(
				/^data:[^;]+;base64,/,
				'',
			);
			buffer = Buffer.from(cleanBase64, 'base64');
		}

		const sha256 = createHash('sha256').update(buffer).digest('hex');
		const shortHash = sha256.slice(0, 8);
		const filename = `tpl_${safeId}_${Date.now()}_${shortHash}${ext}`;
		const relPath = `inst_${instId}/omr_templates/${filename}`;

		if (this.cloudStorage?.isGcsEnabled()) {
			const mime =
				ext === '.png'
					? 'image/png'
					: ext === '.pdf'
						? 'application/pdf'
						: 'image/jpeg';
			await this.cloudStorage.uploadBuffer(relPath, buffer, mime);
		} else {
			const targetDir = getStructuredUploadsDir({
				instituteId: instId,
				moduleName: 'omr_templates',
			});
			writeFileSync(join(targetDir, filename), buffer);
		}

		await this.registerFileManifest({
			instituteId: instId,
			sha256,
			relativePath: relPath,
			filename,
			mimeType:
				ext === '.png'
					? 'image/png'
					: ext === '.pdf'
						? 'application/pdf'
						: 'image/jpeg',
			size: buffer.length,
			moduleName: 'omr_templates',
			entityName: 'OmrTemplate',
		});

		return {
			filename,
			url: `files/uploads/${relPath}`,
			path: `uploads/${relPath}`,
		};
	}

	getOmrTemplateStream(name: string, res: Response): StreamableFile {
		const filePath = join(this.getUploadDir(), 'OMR', 'templates', name);
		const devPath = join(process.cwd(), 'uploads', 'OMR', 'templates', name);

		const targetPath = existsSync(filePath)
			? filePath
			: existsSync(devPath)
			? devPath
			: null;

		if (targetPath) {
			const ext = extname(name).toLowerCase();
			let contentType = 'image/jpeg';
			if (ext === '.png') contentType = 'image/png';
			else if (ext === '.pdf') contentType = 'application/pdf';

			res.set({
				'Content-Type': contentType,
				'Content-Disposition': `inline; filename="${name}"`,
			});
			return new StreamableFile(createReadStream(targetPath));
		}

		throw new NotFoundException(
			`El archivo de plantilla OMR ${name} no existe`,
		);
	}

	getStorageZipStream(): any {
		const JSZip = require('jszip');
		const zip = new JSZip();

		const baseDataDir = getDataDir();
		const dbPath = join(baseDataDir, 'pandora.sqlite');
		if (existsSync(dbPath)) {
			zip.file('data/pandora.sqlite', createReadStream(dbPath));
		}
		const walPath = join(baseDataDir, 'pandora.sqlite-wal');
		if (existsSync(walPath)) {
			zip.file('data/pandora.sqlite-wal', createReadStream(walPath));
		}
		const shmPath = join(baseDataDir, 'pandora.sqlite-shm');
		if (existsSync(shmPath)) {
			zip.file('data/pandora.sqlite-shm', createReadStream(shmPath));
		}

		const uploadsDir = getUploadsDir();
		if (existsSync(uploadsDir)) {
			const addFolderRecursively = (currentDir: string, zipFolder: any) => {
				const items = readdirSync(currentDir);
				for (const item of items) {
					const fullPath = join(currentDir, item);
					try {
						const stat = statSync(fullPath);
						if (stat.isDirectory()) {
							const subZip = zipFolder.folder(item);
							addFolderRecursively(fullPath, subZip);
						} else if (stat.isFile()) {
							zipFolder.file(item, createReadStream(fullPath));
						}
					} catch (_) {}
				}
			};
			const uploadsZipFolder = zip.folder('uploads');
			addFolderRecursively(uploadsDir, uploadsZipFolder);
		}

		return zip.generateNodeStream({
			type: 'nodebuffer',
			streamFiles: true,
			compression: 'DEFLATE',
			compressionOptions: { level: 1 },
		});
	}

	async createStorageZip(): Promise<Buffer> {
		const JSZip = require('jszip');
		const zip = new JSZip();

		const baseDataDir = getDataDir();
		const dbPath = join(baseDataDir, 'pandora.sqlite');
		if (existsSync(dbPath)) {
			zip.file('data/pandora.sqlite', createReadStream(dbPath));
		}
		const walPath = join(baseDataDir, 'pandora.sqlite-wal');
		if (existsSync(walPath)) {
			zip.file('data/pandora.sqlite-wal', createReadStream(walPath));
		}
		const shmPath = join(baseDataDir, 'pandora.sqlite-shm');
		if (existsSync(shmPath)) {
			zip.file('data/pandora.sqlite-shm', createReadStream(shmPath));
		}

		const uploadsDir = getUploadsDir();
		if (existsSync(uploadsDir)) {
			const addFolderRecursively = (currentDir: string, zipFolder: any) => {
				const items = readdirSync(currentDir);
				for (const item of items) {
					const fullPath = join(currentDir, item);
					try {
						const stat = statSync(fullPath);
						if (stat.isDirectory()) {
							const subZip = zipFolder.folder(item);
							addFolderRecursively(fullPath, subZip);
						} else if (stat.isFile()) {
							zipFolder.file(item, createReadStream(fullPath));
						}
					} catch (_) {}
				}
			};
			const uploadsZipFolder = zip.folder('uploads');
			addFolderRecursively(uploadsDir, uploadsZipFolder);
		}

		return await zip.generateAsync({
			type: 'nodebuffer',
			compression: 'DEFLATE',
			compressionOptions: { level: 1 },
		});
	}
}
