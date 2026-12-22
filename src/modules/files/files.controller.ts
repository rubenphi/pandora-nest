import {
	Controller,
	Get,
	StreamableFile,
	Param,
	NotFoundException,
	BadRequestException,
	Post,
	UseInterceptors,
	UploadedFile,
	UploadedFiles,
	Res,
	Delete,
	HttpStatus,
	Body,
	Query,
	Req,
	Logger,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { createReadStream, existsSync } from 'fs';
import { join, extname, basename, normalize } from 'path';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { Auth, User } from 'src/common/decorators';
import { Role, Roles } from '../auth/roles.decorator';
import { User as UserEntity } from '../users/user.entity';
import { FilesService } from './files.service';
import { Request, Response } from 'express';

@ApiTags('Files Routes')
@Controller('files')
export class FilesController {
	private readonly logger = new Logger(FilesController.name);

	constructor(private readonly filesService: FilesService) {}

	private buildNotFoundHtml(): string {
		return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Contenido no disponible</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: linear-gradient(145deg, #f8fafc 0%, #eef2ff 55%, #f1f5f9 100%);
      --card-bg: rgba(255, 255, 255, 0.92);
      --border: rgba(99, 102, 241, 0.24);
      --text: #1e293b;
      --muted: #64748b;
      --accent: #6366f1;
      --accent-soft: rgba(99, 102, 241, 0.12);
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: linear-gradient(145deg, #131126 0%, #1d1838 60%, #16132b 100%);
        --card-bg: rgba(29, 24, 56, 0.92);
        --border: rgba(165, 180, 252, 0.22);
        --text: #f1f5f9;
        --muted: #94a3b8;
        --accent: #a5b4fc;
        --accent-soft: rgba(129, 140, 248, 0.18);
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 420px;
      padding: 32px 24px;
      border-radius: 22px;
      background: var(--card-bg);
      border: 1px dashed var(--border);
      text-align: center;
      box-shadow: 0 20px 45px -15px rgba(15, 23, 42, 0.18);
    }
    .icon-box {
      width: 64px;
      height: 64px;
      margin: 0 auto 16px;
      border-radius: 20px;
      background: var(--accent-soft);
      color: var(--accent);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .chip {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--accent);
      background: var(--accent-soft);
      padding: 4px 10px;
      border-radius: 999px;
      margin-bottom: 10px;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 18px;
      font-weight: 700;
    }
    p {
      margin: 0 0 20px;
      font-size: 14px;
      line-height: 1.5;
      color: var(--muted);
    }
    button {
      border: 1px solid var(--border);
      background: var(--accent-soft);
      color: var(--accent);
      font-size: 13px;
      font-weight: 600;
      padding: 10px 18px;
      border-radius: 999px;
      cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon-box">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="5" y="2" width="14" height="20" rx="2" ry="2"></rect>
        <line x1="12" y1="18" x2="12.01" y2="18"></line>
      </svg>
    </div>
    <span class="chip">Solo versión local</span>
    <h1>Archivo no disponible aquí</h1>
    <p>Este recurso pertenece únicamente a la versión offline o aún no ha sido sincronizado en este servidor.</p>
    <button type="button" onclick="window.close(); history.back();">Volver</button>
  </div>
</body>
</html>`;
	}

	private handleMissingFile(
		fileName: string,
		req: Request | undefined,
		res: Response,
	): never | undefined {
		this.logger.debug(`Archivo no encontrado en almacenamiento: ${fileName}`);
		const accept = String(req?.headers?.accept || '');
		if (accept.includes('text/html')) {
			res
				.status(HttpStatus.NOT_FOUND)
				.type('text/html; charset=utf-8')
				.send(this.buildNotFoundHtml());
			return undefined;
		}
		throw new NotFoundException(
			'El archivo solicitado solo está disponible en la versión local o no se encuentra en este servidor.',
		);
	}

	@Get('export-storage-zip')
	@ApiOperation({ summary: 'Export complete storage folder (sqlite data + uploads) as zip stream' })
	exportStorageZip(@Res() res: Response) {
		const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
		res.set({
			'Content-Type': 'application/zip',
			'Content-Disposition': `attachment; filename="pandora_storage_${timestamp}.zip"`,
		});

		const stream = this.filesService.getStorageZipStream();
		stream.on('error', (err: any) => {
			if (!res.headersSent) {
				res.status(HttpStatus.INTERNAL_SERVER_ERROR).send('Error generating storage zip stream');
			}
		});
		stream.pipe(res);
	}

	@Auth()
	@Post('upload')
	@UseInterceptors(FileInterceptor('file'))
	async uploadFile(
		@UploadedFile() file: Express.Multer.File,
		@User() user: UserEntity,
		@Query('module') queryModule?: string,
		@Body('module') bodyModule?: string,
	) {
		return this.filesService.processUploadedFile(file, user?.institute?.id, {
			module: bodyModule || queryModule,
		});
	}

	@Auth()
	@Post('upload-base64')
	async uploadBase64File(
		@User() user: UserEntity,
		@Body()
		body: {
			base64: string;
			mimeType?: string;
			fileName?: string;
			module?: string;
		},
	) {
		return this.filesService.saveBase64File({
			base64: body?.base64,
			mimeType: body?.mimeType,
			fileName: body?.fileName,
			module: body?.module,
			instituteId: user?.institute?.id,
		});
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator, Role.Teacher)
	@Auth()
	@Post('upload-multiple')
	@ApiOperation({ summary: 'Upload several images at once' })
	@ApiResponse({
		status: 201,
		description: 'Files have been successfully uploaded.',
	})
	@ApiResponse({ status: 400, description: 'No file was sent.' })
	@UseInterceptors(FilesInterceptor('files'))
	async uploadFiles(
		@UploadedFiles() files: Express.Multer.File[],
		@User() user: UserEntity,
		@Query('module') queryModule?: string,
		@Body('module') bodyModule?: string,
	): Promise<{ originalname: string; filename: string; url: string; deduplicated: boolean }[]> {
		if (!files || files.length === 0) {
			throw new BadRequestException('Debe enviar al menos un archivo.');
		}
		const targetModule = bodyModule || queryModule;
		const results: { originalname: string; filename: string; url: string; deduplicated: boolean }[] = [];
		for (const file of files) {
			const processed = await this.filesService.processUploadedFile(
				file,
				user?.institute?.id,
				{ module: targetModule },
			);
			results.push({
				originalname: file.originalname,
				filename: processed.filename,
				url: processed.url,
				deduplicated: processed.deduplicated,
			});
		}
		return results;
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator, Role.Teacher)
	@Auth()
	@Post('upload/test/:quizId')
	@ApiOperation({ summary: 'Upload scanned OMR test sheet for a quiz' })
	@UseInterceptors(FileInterceptor('file'))
	async uploadTestScan(
		@Param('quizId') quizId: string,
		@User() user: UserEntity,
		@UploadedFile() file?: Express.Multer.File,
		@Body() body?: any,
	) {
		return this.filesService.saveTestScan(quizId, file, body, {
			instituteId: user?.institute?.id,
		});
	}

	@Get('uploads/test/:quizId/:name')
	async getTestScanFile(
		@Param('quizId') quizId: string,
		@Param('name') name: string,
		@Req() req: Request,
		@Res({ passthrough: true }) res: Response,
	): Promise<StreamableFile> {
		const safeQuiz = String(quizId || '').replace(/[/\\]/g, '');
		const safeName = String(name || '').replace(/[/\\]/g, '');
		try {
			await this.filesService.ensureLocalFileOnDemand(`test/${safeQuiz}/${safeName}`);
			return this.filesService.getTestScanStream(quizId, name, res);
		} catch (err) {
			const manifestRel = await this.filesService.findManifestRelativePathByFilename(safeName);
			if (manifestRel) {
				return this.streamRelativePath(manifestRel, res, req);
			}
			throw err;
		}
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator, Role.Teacher)
	@Auth()
	@Post('upload/omr/template')
	@ApiOperation({ summary: 'Upload background image for an OMR template' })
	@UseInterceptors(FileInterceptor('file'))
	async uploadOmrTemplateBackground(
		@User() user: UserEntity,
		@UploadedFile() file?: Express.Multer.File,
		@Body() body?: any,
	) {
		const identifier = body?.identifier || body?.slug || 'template';
		if (file) {
			return this.filesService.saveOmrTemplateBackground(
				identifier,
				file.buffer,
				file.originalname,
				user?.institute?.id,
			);
		}
		if (body?.image || body?.base64) {
			return this.filesService.saveOmrTemplateBackground(
				identifier,
				body.image || body.base64,
				body?.originalName,
				user?.institute?.id,
			);
		}
		throw new BadRequestException(
			'Debe enviar un archivo o una imagen base64.',
		);
	}

	@Get('uploads/OMR/templates/:name')
	async getOmrTemplateFile(
		@Param('name') name: string,
		@Req() req: Request,
		@Res({ passthrough: true }) res: Response,
	): Promise<StreamableFile> {
		const safeName = String(name || '').replace(/[/\\]/g, '');
		try {
			await this.filesService.ensureLocalFileOnDemand(`OMR/templates/${safeName}`);
			return this.filesService.getOmrTemplateStream(name, res);
		} catch (err) {
			const manifestRel = await this.filesService.findManifestRelativePathByFilename(safeName);
			if (manifestRel) {
				return this.streamRelativePath(manifestRel, res, req);
			}
			throw err;
		}
	}

	@Get('uploads/surveys/:id/:name')
	async getSurveyScanFile(
		@Param('id') id: string,
		@Param('name') name: string,
		@Req() req: Request,
		@Res({ passthrough: true }) res: Response,
	): Promise<StreamableFile> {
		const safeId = String(id || '').replace(/[/\\]/g, '');
		const safeName = String(name || '').replace(/[/\\]/g, '');
		try {
			await this.filesService.ensureLocalFileOnDemand(`surveys/${safeId}/${safeName}`);
			return this.filesService.getSurveyScanStream(id, name, res);
		} catch (err) {
			const manifestRel = await this.filesService.findManifestRelativePathByFilename(safeName);
			if (manifestRel) {
				return this.streamRelativePath(manifestRel, res, req);
			}
			throw err;
		}
	}

	private resolveContentHeaders(filename: string): {
		contentType: string;
		contentDisposition: string;
	} {
		const fileExtension = extname(filename).toLowerCase();
		let contentType = 'application/octet-stream';
		let contentDisposition = 'attachment';

		switch (fileExtension) {
			case '.pdf':
				contentType = 'application/pdf';
				contentDisposition = 'inline';
				break;
			case '.jpg':
			case '.jpeg':
				contentType = 'image/jpeg';
				contentDisposition = 'inline';
				break;
			case '.png':
				contentType = 'image/png';
				contentDisposition = 'inline';
				break;
			case '.gif':
				contentType = 'image/gif';
				contentDisposition = 'inline';
				break;
			case '.webp':
				contentType = 'image/webp';
				contentDisposition = 'inline';
				break;
			case '.mp4':
				contentType = 'video/mp4';
				contentDisposition = 'inline';
				break;
			case '.webm':
				contentType = 'video/webm';
				contentDisposition = 'inline';
				break;
			case '.mp3':
				contentType = 'audio/mpeg';
				contentDisposition = 'inline';
				break;
			case '.wav':
				contentType = 'audio/wav';
				contentDisposition = 'inline';
				break;
			case '.docx':
				contentType =
					'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
				break;
			case '.doc':
				contentType = 'application/msword';
				break;
			case '.xlsx':
				contentType =
					'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
				break;
			case '.xls':
				contentType = 'application/vnd.ms-excel';
				break;
			case '.pptx':
				contentType =
					'application/vnd.openxmlformats-officedocument.presentationml.presentation';
				break;
			case '.ppt':
				contentType = 'application/vnd.ms-powerpoint';
				break;
			case '.zip':
				contentType = 'application/zip';
				break;
			case '.rar':
				contentType = 'application/x-rar-compressed';
				break;
			case '.txt':
				contentType = 'text/plain';
				contentDisposition = 'inline';
				break;
		}
		return { contentType, contentDisposition };
	}

	private async streamRelativePath(
		relPath: string,
		res: Response,
		req?: Request,
	): Promise<StreamableFile> {
		const cleanRel = normalize(relPath || '')
			.replace(/^(\.\.(\/|\\|$))+/, '')
			.replace(/\\/g, '/')
			.replace(/^\/+/, '');
		if (!cleanRel) {
			throw new NotFoundException('Archivo no encontrado');
		}
		const filePath = join(this.filesService.getUploadDir(), cleanRel);
		let existsLocally = existsSync(filePath);
		const existsRemotely =
			!existsLocally && (await this.filesService.existsInStorage(cleanRel));

		if (!existsLocally && !existsRemotely) {
			existsLocally = await this.filesService.ensureLocalFileOnDemand(cleanRel);
		}

		if (!existsLocally && !existsRemotely) {
			return this.handleMissingFile(basename(cleanRel), req, res) as any;
		}

		const safeName = basename(cleanRel);
		const { contentType, contentDisposition } =
			this.resolveContentHeaders(safeName);
		res.set({
			'Content-Type': contentType,
			'Content-Disposition': `${contentDisposition}; filename="${safeName}"`,
		});
		return new StreamableFile(
			existsLocally
				? createReadStream(filePath)
				: this.filesService.getStorageReadStream(cleanRel),
		);
	}

	@Get('uploads/inst_:instituteId/*')
	async getInstituteWildcardFile(
		@Param('instituteId') instituteId: string,
		@Req() req: Request,
		@Res({ passthrough: true }) res: Response,
	): Promise<StreamableFile> {
		const safeInst = Number(instituteId);
		if (Number.isNaN(safeInst) || safeInst <= 0) {
			throw new NotFoundException('Institución inválida');
		}
		const rawSubPath = String((req.params as any)?.[0] || '').trim();
		const cleanSubPath = normalize(rawSubPath)
			.replace(/^(\.\.(\/|\\|$))+/, '')
			.replace(/\\/g, '/')
			.replace(/^\/+/, '');
		if (!cleanSubPath || cleanSubPath.includes('..')) {
			throw new NotFoundException('Ruta de archivo inválida');
		}
		const relPath = `inst_${safeInst}/${cleanSubPath}`;
		return this.streamRelativePath(relPath, res, req);
	}

	@Get('uploads/:name')
	async getFile(
		@Param('name') name: string,
		@Req() req: Request,
		@Res({ passthrough: true }) res: Response,
	): Promise<StreamableFile> {
		const safeName = String(name || '').replace(/[/\\]/g, '');
		let filePath = join(this.filesService.getUploadDir(), safeName);
		if (!existsSync(filePath)) {
			const inst1Path = join(this.filesService.getUploadDir(), 'inst_1', safeName);
			if (existsSync(inst1Path)) {
				filePath = inst1Path;
			}
		}
		if (!existsSync(filePath)) {
			await this.filesService.ensureLocalFileOnDemand(safeName);
		}
		if (!existsSync(filePath)) {
			const manifestRel =
				await this.filesService.findManifestRelativePathByFilename(safeName);
			if (manifestRel) {
				return this.streamRelativePath(manifestRel, res, req);
			}
		}
		if (existsSync(filePath)) {
			const fileExtension = extname(name).toLowerCase();
			let contentType = 'application/octet-stream'; // Default
			let contentDisposition = 'attachment'; // Default to download

			switch (fileExtension) {
				case '.pdf':
					contentType = 'application/pdf';
					contentDisposition = 'inline';
					break;
				case '.jpg':
				case '.jpeg':
					contentType = 'image/jpeg';
					contentDisposition = 'inline';
					break;
				case '.png':
					contentType = 'image/png';
					contentDisposition = 'inline';
					break;
				case '.gif':
					contentType = 'image/gif';
					contentDisposition = 'inline';
					break;
				case '.mp4':
					contentType = 'video/mp4';
					contentDisposition = 'inline';
					break;
				case '.webm':
					contentType = 'video/webm';
					contentDisposition = 'inline';
					break;
				case '.mp3':
					contentType = 'audio/mpeg';
					contentDisposition = 'inline';
					break;
				case '.wav':
					contentType = 'audio/wav';
					contentDisposition = 'inline';
					break;
				case '.docx':
					contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
					contentDisposition = 'attachment';
					break;
				case '.doc':
					contentType = 'application/msword';
					contentDisposition = 'attachment';
					break;
				case '.xlsx':
					contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
					contentDisposition = 'attachment';
					break;
				case '.xls':
					contentType = 'application/vnd.ms-excel';
					contentDisposition = 'attachment';
					break;
				case '.pptx':
					contentType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
					contentDisposition = 'attachment';
					break;
				case '.ppt':
					contentType = 'application/vnd.ms-powerpoint';
					contentDisposition = 'attachment';
					break;
				case '.zip':
					contentType = 'application/zip';
					contentDisposition = 'attachment';
					break;
				case '.rar':
					contentType = 'application/x-rar-compressed';
					contentDisposition = 'attachment';
					break;
				case '.txt':
					contentType = 'text/plain';
					contentDisposition = 'inline';
					break;
				// Add more cases for other viewable types if needed
			}

			res.set({
				'Content-Type': contentType,
				'Content-Disposition': `${contentDisposition}; filename="${name}"`, // Use filename for download
			});

			const file = createReadStream(filePath);
			return new StreamableFile(file);
		} else {
			return this.handleMissingFile(name, req, res) as any;
		}
	}

	@Auth()
	@Delete('uploads/:name')
	async deleteFile(
		@Param('name') name: string,
		@User() user: UserEntity,
		@Res() res: Response,
	) {
		try {
			await this.filesService.deleteFile(name, user?.institute?.id);
			return res.status(HttpStatus.NO_CONTENT).send();
		} catch (error) {
			throw new NotFoundException(`Failed to delete file ${name}.`);
		}
	}
}
