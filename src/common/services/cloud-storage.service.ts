import { Injectable, Logger } from '@nestjs/common';
import { Storage } from '@google-cloud/storage';
import {
	createReadStream,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	copyFileSync,
	statSync,
	unlinkSync,
	writeFileSync,
} from 'fs';
import { basename, dirname, join, normalize } from 'path';
import { Readable } from 'stream';
import { getUploadsDir } from '../utils/paths.util';

@Injectable()
export class CloudStorageService {
	private readonly logger = new Logger(CloudStorageService.name);
	private storageClient: Storage | null = null;

	public isGcsEnabled(): boolean {
		const driver = (process.env.STORAGE_DRIVER || 'local').toLowerCase();
		return driver === 'gcs' && Boolean(process.env.GCS_BUCKET);
	}

	private getBucketName(): string {
		return process.env.GCS_BUCKET || '';
	}

	private getClient(): Storage {
		if (!this.storageClient) {
			this.storageClient = new Storage();
		}
		return this.storageClient;
	}

	private normalizeRel(relativePath: string): string {
		return normalize(relativePath || '')
			.replace(/^(\.\.(\/|\\|$))+/, '')
			.replace(/\\/g, '/')
			.replace(/^\/+/, '');
	}

	public async uploadBuffer(
		relativePath: string,
		buffer: Buffer,
		contentType = 'application/octet-stream',
	): Promise<void> {
		const cleanRel = this.normalizeRel(relativePath);
		if (this.isGcsEnabled()) {
			const bucket = this.getClient().bucket(this.getBucketName());
			const file = bucket.file(cleanRel);
			await file.save(buffer, {
				resumable: false,
				contentType,
			});
			return;
		}

		const fullPath = join(getUploadsDir(), cleanRel);
		const dir = dirname(fullPath);
		if (!existsSync(dir)) {
			mkdirSync(dir, { recursive: true });
		}
		writeFileSync(fullPath, buffer);
	}

	public async exists(relativePath: string): Promise<boolean> {
		const cleanRel = this.normalizeRel(relativePath);
		if (this.isGcsEnabled()) {
			try {
				const [exists] = await this.getClient()
					.bucket(this.getBucketName())
					.file(cleanRel)
					.exists();
				return Boolean(exists);
			} catch (err: any) {
				this.logger.warn(`[GCS] Error verificando existencia ${cleanRel}: ${err?.message}`);
				return false;
			}
		}
		return existsSync(join(getUploadsDir(), cleanRel));
	}

	public getReadStream(relativePath: string): Readable {
		const cleanRel = this.normalizeRel(relativePath);
		if (this.isGcsEnabled()) {
			return this.getClient()
				.bucket(this.getBucketName())
				.file(cleanRel)
				.createReadStream();
		}
		return createReadStream(join(getUploadsDir(), cleanRel));
	}

	public async readBuffer(relativePath: string): Promise<Buffer> {
		const cleanRel = this.normalizeRel(relativePath);
		if (this.isGcsEnabled()) {
			const [buf] = await this.getClient()
				.bucket(this.getBucketName())
				.file(cleanRel)
				.download();
			return buf;
		}
		return readFileSync(join(getUploadsDir(), cleanRel));
	}

	public async deleteObject(relativePath: string): Promise<void> {
		const cleanRel = this.normalizeRel(relativePath);
		if (this.isGcsEnabled()) {
			await this.getClient()
				.bucket(this.getBucketName())
				.file(cleanRel)
				.delete({ ignoreNotFound: true })
				.catch(() => null);
			return;
		}
		const fullPath = join(getUploadsDir(), cleanRel);
		if (existsSync(fullPath)) {
			try {
				unlinkSync(fullPath);
			} catch (_) {}
		}
	}

	public async copyObject(
		sourceRelPath: string,
		destRelPath: string,
	): Promise<boolean> {
		const src = this.normalizeRel(sourceRelPath);
		const dst = this.normalizeRel(destRelPath);
		if (!src || !dst || src === dst) return false;
		if (this.isGcsEnabled()) {
			const bucket = this.getClient().bucket(this.getBucketName());
			const srcFile = bucket.file(src);
			const [exists] = await srcFile.exists();
			if (!exists) return false;
			await srcFile.copy(bucket.file(dst));
			return true;
		}
		const srcFull = join(getUploadsDir(), src);
		if (!existsSync(srcFull)) return false;
		const dstFull = join(getUploadsDir(), dst);
		const dir = dirname(dstFull);
		if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
		copyFileSync(srcFull, dstFull);
		return true;
	}

	public async moveObject(
		sourceRelPath: string,
		destRelPath: string,
	): Promise<boolean> {
		const src = this.normalizeRel(sourceRelPath);
		const dst = this.normalizeRel(destRelPath);
		if (!src || !dst || src === dst) return false;
		if (this.isGcsEnabled()) {
			const copied = await this.copyObject(src, dst);
			if (!copied) return false;
			await this.deleteObject(src);
			return true;
		}
		const srcFull = join(getUploadsDir(), src);
		if (!existsSync(srcFull)) return false;
		const dstFull = join(getUploadsDir(), dst);
		const dir = dirname(dstFull);
		if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
		try {
			renameSync(srcFull, dstFull);
		} catch (_) {
			copyFileSync(srcFull, dstFull);
			unlinkSync(srcFull);
		}
		return true;
	}

	public async listObjects(prefix = ''): Promise<
		Array<{ relativePath: string; filename: string; size: number }>
	> {
		const cleanPrefix = this.normalizeRel(prefix).replace(/\/+$/, '');
		if (this.isGcsEnabled()) {
			const gcsPrefix = cleanPrefix ? `${cleanPrefix}/` : undefined;
			const [files] = await this.getClient()
				.bucket(this.getBucketName())
				.getFiles({ prefix: gcsPrefix });
			const out: Array<{
				relativePath: string;
				filename: string;
				size: number;
			}> = [];
			for (const file of files) {
				const name = String(file.name || '');
				if (!name || name.endsWith('/')) continue;
				if (name.startsWith('informes/') || name.includes('/informes/')) {
					continue;
				}
				out.push({
					relativePath: name,
					filename: basename(name),
					size: Number(file.metadata?.size || 0),
				});
			}
			return out;
		}

		const targetDir = cleanPrefix
			? join(getUploadsDir(), cleanPrefix)
			: getUploadsDir();
		if (!existsSync(targetDir)) return [];

		const out: Array<{ relativePath: string; filename: string; size: number }> =
			[];
		const walkLocal = (dir: string, relBase: string) => {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const fullPath = join(dir, entry.name);
				const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;
				if (entry.isDirectory()) {
					if (entry.name === 'informes') continue;
					walkLocal(fullPath, relPath);
				} else if (entry.isFile()) {
					out.push({
						relativePath: relPath,
						filename: entry.name,
						size: statSync(fullPath).size,
					});
				}
			}
		};
		walkLocal(targetDir, cleanPrefix);
		return out;
	}
}
