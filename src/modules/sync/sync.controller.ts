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
import { RolesGuard } from '../auth/guards/roles.guard';
import { Role, Roles } from '../auth/roles.decorator';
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
		const instituteId = await this.syncService.resolveSyncInstituteId(user);
		return this.syncService.getStatus(instituteId ?? undefined);
	}

	@ApiBearerAuth()
	@UseGuards(SyncAuthGuard)
	@Post('push')
	async push(@Body() body: SyncPushDto, @User() user: any) {
		const instituteId = await this.syncService.resolveSyncInstituteId(user, {
			allowProvisionFromBatch: body,
			requireExisting: true,
			checkCloudUser: true,
		});
		return this.syncService.applyRemoteBatch(
			body,
			instituteId ?? undefined,
			user,
		);
	}

	@ApiBearerAuth()
	@UseGuards(SyncAuthGuard)
	@Get('pull')
	async pull(
		@User() user: any,
		@Query('since') since?: string,
		@Query('limit') limit?: string,
		@Query('cursor') cursor?: string,
		@Query('year') year?: string,
		@Query('includeBase') includeBase?: string,
	) {
		const instituteId = await this.syncService.resolveSyncInstituteId(user, {
			checkCloudUser: true,
		});
		if (!instituteId) {
			return {
				items: [],
				hasMore: false,
				nextCursor: null,
				serverTime: new Date().toISOString(),
			};
		}
		const parsedYear = year ? Number(year) : undefined;
		const includeBaseFlag = includeBase === 'false' ? false : true;
		return this.syncService.pullChanges(
			since,
			limit ? Number(limit) : 500,
			instituteId,
			cursor,
			parsedYear && Number.isFinite(parsedYear) ? parsedYear : undefined,
			includeBaseFlag,
		);
	}

	@ApiBearerAuth()
	@UseGuards(SyncAuthGuard)
	@Get('years')
	async getAvailableYears(@User() user: any) {
		const instituteId = await this.syncService.resolveSyncInstituteId(user);
		if (!instituteId) {
			return { years: [] };
		}
		return this.syncService.getAvailableYears(instituteId);
	}

	@ApiBearerAuth()
	@UseGuards(SyncAuthGuard)
	@Post('files/check')
	async checkFiles(@Body() body: { hashes: string[] }, @User() user: any) {
		const instituteId = await this.syncService.resolveSyncInstituteId(user);
		if (!instituteId) {
			return { missing: body?.hashes || [] };
		}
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
		const instituteId = await this.syncService.resolveSyncInstituteId(user, {
			requireExisting: true,
			checkCloudUser: true,
		});
		return this.syncService.saveUploadedFile(
			file,
			sha256,
			relativePath,
			instituteId ?? undefined,
		);
	}

	@ApiBearerAuth()
	@UseGuards(SyncAuthGuard)
	@Get('files/manifest')
	async getFilesManifest(
		@User() user: any,
		@Query('scope') scope?: string,
		@Query('userSyncUuid') userSyncUuid?: string,
	) {
		const instituteId = await this.syncService.resolveSyncInstituteId(user, {
			checkCloudUser: true,
		});
		if (!instituteId) {
			return { files: [] };
		}
		const safeScope = scope === 'my_load' ? 'my_load' : 'all';
		const authUserId = Number(user?.id) > 0 ? Number(user.id) : undefined;
		return this.syncService.getFilesManifest(
			instituteId,
			safeScope,
			userSyncUuid,
			authUserId,
		);
	}

	@ApiBearerAuth()
	@UseGuards(SyncAuthGuard)
	@Get('files/:sha256')
	async downloadFile(
		@Param('sha256') sha256: string,
		@User() user: any,
		@Res() res: Response,
	) {
		const instituteId = await this.syncService.resolveSyncInstituteId(user, {
			requireExisting: true,
			checkCloudUser: true,
		});
		const info = await this.syncService.getFileForDownload(
			sha256,
			instituteId ?? undefined,
		);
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
			cutoff?: string;
			batchSize?: number;
			mediaScope?: 'all' | 'my_load';
			userSyncUuid?: string;
			remoteAuthToken?: string;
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
			remoteAuthToken: body.remoteAuthToken,
			instituteId,
			cursor: body.cursor,
			since: body.since,
			cutoff: body.cutoff,
			batchSize: body.batchSize,
			mediaScope: body.mediaScope,
			userSyncUuid: body.userSyncUuid || user?.syncUuid,
		});
	}

	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard)
	@Post('client/start')
	startClientSync(
		@Body()
		body: {
			targetUrl: string;
			targetType: 'lan' | 'cloud';
			direction?: 'both' | 'upload' | 'download';
			includeFiles?: boolean;
			includeDatabase?: boolean;
			year?: number;
			includeBase?: boolean;
			mediaScope?: 'all' | 'my_load';
			userSyncUuid?: string;
			remoteAuthToken?: string;
		},
		@User() user: any,
		@Req() req: Request,
	) {
		const instituteId = resolveUserInstituteId(user);
		const authHeader = req.headers['authorization'];
		return this.syncService.startClientSyncJob({
			targetUrl: body.targetUrl,
			targetType: body.targetType || 'lan',
			direction: body.direction || 'both',
			includeFiles: body.includeFiles !== false,
			includeDatabase: body.includeDatabase !== false,
			year: body.year ? Number(body.year) : undefined,
			includeBase: body.includeBase,
			mediaScope: body.mediaScope,
			userSyncUuid: body.userSyncUuid || user?.syncUuid,
			authHeader,
			remoteAuthToken: body.remoteAuthToken,
			instituteId,
		});
	}

	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard)
	@Post('client/years')
	getRemoteAvailableYears(
		@Body()
		body: {
			targetUrl: string;
			targetType: 'lan' | 'cloud';
			remoteAuthToken?: string;
		},
		@User() user: any,
		@Req() req: Request,
	) {
		const instituteId = resolveUserInstituteId(user);
		const authHeader = req.headers['authorization'];
		return this.syncService.fetchRemoteAvailableYears({
			targetUrl: body.targetUrl,
			targetType: body.targetType || 'lan',
			authHeader,
			remoteAuthToken: body.remoteAuthToken,
			instituteId,
			userSyncUuid: user?.syncUuid,
		});
	}

	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard)
	@Get('client/progress')
	getClientSyncProgress() {
		return this.syncService.getClientSyncProgress();
	}

	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard)
	@Post('client/cancel')
	cancelClientSync() {
		return this.syncService.cancelClientSyncJob();
	}

	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard)
	@Post('files/cleanup-orphans')
	async cleanupOrphans(@User() user: any, @Body() body?: { dryRun?: boolean }) {
		const instituteId = resolveUserInstituteId(user);
		return this.syncService.cleanupOrphanFiles(Boolean(body?.dryRun), instituteId);
	}

	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard)
	@Post('files/cleanup-by-year')
	async cleanupFilesByYear(
		@User() user: any,
		@Body() body: { year: number; dryRun?: boolean },
	) {
		const instituteId = resolveUserInstituteId(user);
		return this.syncService.cleanupFilesByYear({
			year: Number(body?.year),
			dryRun: Boolean(body?.dryRun),
			instituteId,
		});
	}

	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(Role.Admin, Role.SuperAdmin)
	@Post('cloud/files/cleanup-by-year')
	async cleanupCloudFilesByYear(
		@User() user: any,
		@Body() body: { year: number; dryRun?: boolean },
	) {
		const instituteId = resolveUserInstituteId(user);
		return this.syncService.cleanupFilesByYear({
			year: Number(body?.year),
			dryRun: Boolean(body?.dryRun),
			instituteId,
		});
	}

	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard, RolesGuard)
	@Roles(Role.Admin, Role.SuperAdmin)
	@Post('cloud/files/cleanup-orphans')
	async cleanupCloudOrphans(
		@User() user: any,
		@Body() body?: { dryRun?: boolean },
	) {
		const instituteId = resolveUserInstituteId(user);
		return this.syncService.cleanupOrphanFiles(Boolean(body?.dryRun), instituteId);
	}
}
