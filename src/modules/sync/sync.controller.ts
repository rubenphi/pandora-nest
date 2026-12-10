import {
	Body,
	Controller,
	Get,
	Param,
	Post,
	Query,
	Req,
	Res,
	UploadedFile,
	UseGuards,
	UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SyncAuthGuard } from './sync.guard';
import { User } from '../../common/decorators';
import { resolveUserInstituteId } from '../../common/utils/tenant.util';
import { SyncPushDto, SyncService } from './sync.service';

@ApiTags('Sync')
@Controller('api/sync')
export class SyncController {
	constructor(private readonly syncService: SyncService) {}

	@Get('info')
	async getInfo() {
		return this.syncService.getInfo();
	}

	@ApiBearerAuth()
	@UseGuards(SyncAuthGuard)
	@Get('status')
	async getStatus(@User() user: any) {
		const instituteId = resolveUserInstituteId(user);
		return this.syncService.getStatus(instituteId);
	}

	@ApiBearerAuth()
	@UseGuards(SyncAuthGuard)
	@Post('push')
	async push(@Body() body: SyncPushDto, @User() user: any) {
		const instituteId = resolveUserInstituteId(user);
		return this.syncService.applyRemoteBatch(body, instituteId);
	}

	@ApiBearerAuth()
	@UseGuards(SyncAuthGuard)
	@Get('pull')
	async pull(
		@User() user: any,
		@Query('since') since?: string,
		@Query('limit') limit?: string,
		@Query('cursor') cursor?: string,
	) {
		const instituteId = resolveUserInstituteId(user);
		return this.syncService.pullChanges(
			since,
			limit ? Number(limit) : 500,
			instituteId,
			cursor,
		);
	}

	@ApiBearerAuth()
	@UseGuards(SyncAuthGuard)
	@Post('files/check')
	async checkFiles(@Body() body: { hashes: string[] }, @User() user: any) {
		const instituteId = resolveUserInstituteId(user);
		return this.syncService.checkMissingFiles(body?.hashes || [], instituteId);
	}

	@ApiBearerAuth()
	@UseGuards(SyncAuthGuard)
	@Post('files/upload')
	@UseInterceptors(
		FileInterceptor('file', {
			storage: memoryStorage(),
			limits: { fileSize: 50 * 1024 * 1024 },
		}),
	)
	async uploadFile(
		@User() user: any,
		@UploadedFile() file: Express.Multer.File,
		@Body('sha256') sha256?: string,
		@Body('relativePath') relativePath?: string,
	) {
		const instituteId = resolveUserInstituteId(user);
		return this.syncService.saveUploadedFile(file, sha256, relativePath, instituteId);
	}

	@ApiBearerAuth()
	@UseGuards(SyncAuthGuard)
	@Get('files/:sha256')
	async downloadFile(
		@Param('sha256') sha256: string,
		@User() user: any,
		@Res() res: Response,
	) {
		const instituteId = resolveUserInstituteId(user);
		const info = await this.syncService.getFileForDownload(sha256, instituteId);
		res.setHeader('Content-Type', info.mimeType);
		res.setHeader(
			'Content-Disposition',
			`attachment; filename="${encodeURIComponent(info.filename)}"`,
		);
		info.stream.pipe(res);
	}

	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard)
	@Post('client/step')
	async runClientStep(
		@Body()
		body: {
			step: 'push' | 'pull' | 'upload_files' | 'download_files';
			targetUrl: string;
			targetType: 'lan' | 'cloud';
			cursor?: string;
			since?: string;
			batchSize?: number;
		},
		@User() user: any,
		@Req() req: Request,
	) {
		const instituteId = resolveUserInstituteId(user);
		const authHeader = req.headers['authorization'];
		return this.syncService.executeClientSyncStep({
			step: body.step,
			targetUrl: body.targetUrl,
			targetType: body.targetType || 'lan',
			authHeader,
			instituteId,
			cursor: body.cursor,
			since: body.since,
			batchSize: body.batchSize,
		});
	}

	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard)
	@Post('files/cleanup-orphans')
	async cleanupOrphans(@User() user: any, @Body() body?: { dryRun?: boolean }) {
		const instituteId = resolveUserInstituteId(user);
		return this.syncService.cleanupOrphanFiles(Boolean(body?.dryRun), instituteId);
	}
}
