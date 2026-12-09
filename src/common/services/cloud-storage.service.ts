import { Injectable, Logger } from '@nestjs/common';
import { Storage } from '@google-cloud/storage';
import {
	createReadStream,
	existsSync,
	mkdirSync,
	readFileSync,
	unlinkSync,
	writeFileSync,
} from 'fs';
import { dirname, join, normalize } from 'path';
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
}
