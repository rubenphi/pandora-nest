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
	createReadStream,
	readdirSync,
	statSync,
} from 'fs';
import { Response } from 'express';
import {
	getUploadsDir,
	getInstituteUploadsDir,
	getDataDir,
} from '../../common/utils/paths.util';

const MAX_VIDEO_BYTES = 25 * 1024 * 1024; // 25 MB solo para videos
const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.webm', '.mov', '.avi', '.m4v']);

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

	/**
	 * Valida tamaño si es video y deduplica el archivo por sha256 usando sync_file_manifest,
	 * aislado por institución (uploads/inst_<instituteId>/).
	 */
	async processUploadedFile(
		file: Express.Multer.File,
		instituteId?: number | null,
	): Promise<{ filename: string; url: string; deduplicated: boolean }> {
		if (!file) {
			throw new BadRequestException('Archivo no recibido.');
		}
		this.validateVideoSize(file);

		const instId = instituteId ? Number(instituteId) : null;
		const relPath = instId ? `inst_${instId}/${file.filename}` : file.filename;
		const filePath = file.path || join(getInstituteUploadsDir(instId), file.filename);
		if (!this.dataSource || !existsSync(filePath)) {
			return {
				filename: file.filename,
				url: `files/uploads/${relPath}`,
				deduplicated: false,
			};
		}

		try {
			const buf = readFileSync(filePath);
			const sha256 = createHash('sha256').update(buf).digest('hex');
			const manifestRepo = this.dataSource.getRepository(SyncFileManifest);

			const existing = await manifestRepo.findOne({
				where: instId ? { sha256, instituteId: instId } : { sha256 },
			});
			if (existing && existing.relativePath) {
				const existingExists = this.cloudStorage
					? await this.cloudStorage.exists(existing.relativePath)
					: existsSync(join(this.getUploadDir(), existing.relativePath));
				if (existingExists && existing.relativePath !== relPath) {
					try {
						unlinkSync(filePath);
					} catch (_) {}
					const existingName = basename(existing.relativePath);
					return {
						filename: existingName,
						url: `files/uploads/${existing.relativePath.replace(/\\/g, '/')}`,
						deduplicated: true,
					};
				}
			}

			if (this.cloudStorage?.isGcsEnabled()) {
				await this.cloudStorage.uploadBuffer(
					relPath,
					buf,
					file.mimetype || 'application/octet-stream',
				);
				try {
					unlinkSync(filePath);
				} catch (_) {}
			}

			await manifestRepo
				.save(
					manifestRepo.create({
						instituteId: instId,
						sha256,
						relativePath: relPath,
						filename: file.filename,
						mimeType: file.mimetype || 'application/octet-stream',
						size: buf.length,
						uploadedToTarget: false,
					}),
				)
				.catch(() => null);
		} catch (_) {}

		return {
			filename: file.filename,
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
	): Promise<{ filename: string; url: string; path: string }> {
		const baseUploadDir = this.getUploadDir();
		const testDir = join(baseUploadDir, 'test', quizId);
		if (!existsSync(testDir)) {
			mkdirSync(testDir, { recursive: true });
		}

		// También asegurar reflejo en ./uploads/test/:quizId relativo a cwd
		const devTestDir = join(process.cwd(), 'uploads', 'test', quizId);
		if (devTestDir !== testDir && !existsSync(devTestDir)) {
			try {
				mkdirSync(devTestDir, { recursive: true });
			} catch (_) {}
		}

		const studentCode = body?.studentCode || body?.studentId || 'scan';
		const section = body?.section ? `_sec${body.section}` : '';

		// Si es un escaneo de un estudiante específico, borrar cualquier escaneo previo de ese estudiante y sección
		if (studentCode !== 'scan') {
			this.deleteStudentScans(quizId, String(studentCode), body?.section);
		}
		if (body?.studentId && String(body?.studentId) !== String(studentCode)) {
			this.deleteStudentScans(quizId, String(body.studentId), body?.section);
		}

		const timestamp = Date.now();
		const filename = `${studentCode}${section}_${timestamp}.png`;
		const filePath = join(testDir, filename);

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

		writeFileSync(filePath, buffer);

		if (devTestDir !== testDir && existsSync(devTestDir)) {
			try {
				writeFileSync(join(devTestDir, filename), buffer);
			} catch (_) {}
		}

		const relativeUrl = `files/uploads/test/${quizId}/${filename}`;
		return {
			filename,
			url: relativeUrl,
			path: `uploads/test/${quizId}/${filename}`,
		};
	}

	saveSurveyScan(
		scopeId: string | number,
		base64Image: string,
		code?: string,
	): { filename: string; url: string; path: string } {
		const baseUploadDir = this.getUploadDir();
		const surveyDir = join(baseUploadDir, 'surveys', String(scopeId));
		if (!existsSync(surveyDir)) {
			mkdirSync(surveyDir, { recursive: true });
		}

		const devSurveyDir = join(
			process.cwd(),
			'uploads',
			'surveys',
			String(scopeId),
		);
		if (devSurveyDir !== surveyDir && !existsSync(devSurveyDir)) {
			try {
				mkdirSync(devSurveyDir, { recursive: true });
			} catch (_) {}
		}

		const safeCode = code
			? String(code).replace(/[^a-zA-Z0-9_-]/g, '')
			: 'scan';
		const filename = `${safeCode}_${Date.now()}.png`;
		const filePath = join(surveyDir, filename);

		const base64Data = base64Image.replace(/^data:image\/\w+;base64,/, '');
		const buffer = Buffer.from(base64Data, 'base64');
		writeFileSync(filePath, buffer);

		if (devSurveyDir !== surveyDir && existsSync(devSurveyDir)) {
			try {
				writeFileSync(join(devSurveyDir, filename), buffer);
			} catch (_) {}
		}

		return {
			filename,
			url: `files/uploads/surveys/${scopeId}/${filename}`,
			path: `uploads/surveys/${scopeId}/${filename}`,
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

	saveOmrTemplateBackground(
		identifier: string,
		dataOrBuffer: string | Buffer,
		originalName?: string,
	): { filename: string; url: string; path: string } {
		const baseUploadDir = this.getUploadDir();
		const omrDir = join(baseUploadDir, 'OMR', 'templates');
		if (!existsSync(omrDir)) {
			mkdirSync(omrDir, { recursive: true });
		}

		const devOmrDir = join(process.cwd(), 'uploads', 'OMR', 'templates');
		if (devOmrDir !== omrDir && !existsSync(devOmrDir)) {
			try {
				mkdirSync(devOmrDir, { recursive: true });
			} catch (_) {}
		}

		const safeId = identifier
			? String(identifier).replace(/[^a-zA-Z0-9_-]/g, '')
			: 'template';
		const ext = originalName
			? extname(originalName).toLowerCase() || '.jpg'
			: '.jpg';
		const filename = `${safeId}_${Date.now()}${ext}`;
		const filePath = join(omrDir, filename);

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

		writeFileSync(filePath, buffer);

		if (devOmrDir !== omrDir && existsSync(devOmrDir)) {
			try {
				writeFileSync(join(devOmrDir, filename), buffer);
			} catch (_) {}
		}

		return {
			filename,
			url: `files/uploads/OMR/templates/${filename}`,
			path: `uploads/OMR/templates/${filename}`,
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
