import {
	Controller,
	Get,
	Post,
	Delete,
	Param,
	Query,
	Body,
	UseInterceptors,
	UploadedFiles,
	ParseIntPipe,
	BadRequestException,
	HttpStatus,
	Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ActivityEvidencesService } from './activity-evidences.service';
import { resolveUserInstituteId } from '../../common/utils/tenant.util';
import { Response } from 'express';
import { Auth, User } from 'src/common/decorators';
import { User as UserEntity } from '../users/user.entity';
import { Role, Roles } from '../auth/roles.decorator';

@ApiTags('Activity Evidences')
@Controller('activity-evidences')
export class ActivityEvidencesController {
	constructor(private readonly evidencesService: ActivityEvidencesService) {}

	@Auth()
	@Post('upload')
	@UseInterceptors(FilesInterceptor('files'))
	async uploadEvidence(
		@UploadedFiles() files: Express.Multer.File[],
		@User() user: UserEntity,
		@Body('studentId') studentIdStr?: string,
		@Body('studentIds') studentIdsRaw?: any,
		@Body('activityId') activityIdStr?: string,
		@Body('instituteId') instituteIdStr?: string,
		@Body('authCode') authCode?: string,
	) {
		let studentIds: number[] = [];

		if (studentIdsRaw) {
			if (Array.isArray(studentIdsRaw)) {
				studentIds = studentIdsRaw.map((id) => parseInt(id, 10)).filter((id) => !isNaN(id));
			} else if (typeof studentIdsRaw === 'string') {
				try {
					const parsed = JSON.parse(studentIdsRaw);
					if (Array.isArray(parsed)) {
						studentIds = parsed.map((id) => parseInt(id, 10)).filter((id) => !isNaN(id));
					}
				} catch {
					studentIds = studentIdsRaw
						.split(',')
						.map((id) => parseInt(id.trim(), 10))
						.filter((id) => !isNaN(id));
				}
			}
		}

		if (studentIds.length === 0 && studentIdStr) {
			const singleId = parseInt(studentIdStr, 10);
			if (!isNaN(singleId)) {
				studentIds = [singleId];
			}
		}

		if (studentIds.length === 0 && user?.id) {
			studentIds = [user.id];
		}

		const activityId = parseInt(activityIdStr, 10);
		const instituteId = resolveUserInstituteId(user, instituteIdStr);

		if (studentIds.length === 0 || isNaN(activityId)) {
			throw new BadRequestException(
				'studentId o studentIds y activityId deben ser valores válidos.',
			);
		}

		if (!files || files.length === 0) {
			throw new BadRequestException('Se debe subir al menos un archivo.');
		}

		const savedEvidences = await this.evidencesService.processAndSaveEvidenceForStudents(
			files,
			studentIds,
			activityId,
			instituteId,
			user,
			authCode,
		);

		return {
			message: 'Evidencia procesada y guardada correctamente en PDF.',
			evidence: savedEvidences[0],
			evidences: savedEvidences,
		};
	}

	@Auth()
	@Get('status/:activityId')
	async getActivityDeliveryStatus(
		@Param('activityId', ParseIntPipe) activityId: number,
		@User() user: UserEntity,
	) {
		return await this.evidencesService.getActivityDeliveryStatus(activityId, user);
	}

	@Auth()
	@Get('activity/:activityId')
	async getEvidencesByActivity(@Param('activityId', ParseIntPipe) activityId: number) {
		return await this.evidencesService.findByActivity(activityId);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator, Role.Teacher)
	@Auth()
	@Post('physical')
	async setPhysicalDelivery(
		@Body('studentId') studentId: number,
		@Body('activityId') activityId: number,
		@Body('instituteId') instituteId: number,
		@Body('delivered') delivered: boolean,
		@User() user: UserEntity,
		@Body('sharedToken') sharedToken?: string,
	) {
		const validInstId = resolveUserInstituteId(user, instituteId);
		return await this.evidencesService.markPhysicalDelivery(
			Number(studentId),
			Number(activityId),
			validInstId,
			delivered !== false,
			sharedToken,
		);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator, Role.Teacher)
	@Auth()
	@Post('physical-bulk')
	async setBulkPhysicalDelivery(
		@Body('studentIds') studentIds: number[],
		@Body('activityId') activityId: number,
		@Body('instituteId') instituteId: number,
		@Body('delivered') delivered: boolean,
		@User() user: UserEntity,
		@Body('isGroup') isGroup?: boolean,
		@Body('sharedToken') sharedToken?: string,
	) {
		const validInstId = resolveUserInstituteId(user, instituteId);
		return await this.evidencesService.markBulkPhysicalDelivery(
			(studentIds || []).map(Number),
			Number(activityId),
			validInstId,
			delivered !== false,
			isGroup === true,
			sharedToken,
		);
	}

	@Auth()
	@Get('activity/:activityId/student/:studentId')
	async getEvidenceByStudentAndActivity(
		@Param('activityId', ParseIntPipe) activityId: number,
		@Param('studentId', ParseIntPipe) studentId: number,
	) {
		const evidence = await this.evidencesService.findByStudentAndActivity(studentId, activityId);
		return evidence || { message: 'Sin evidencia registrada', evidence: null };
	}

	@Auth()
	@Delete(':id')
	async deleteEvidence(
		@Param('id', ParseIntPipe) id: number,
		@Query('deleteShared') deleteSharedStr: string,
		@Query('authCode') authCode: string,
		@User() user: UserEntity,
		@Res() res: Response,
	) {
		const deleteShared = deleteSharedStr === 'true';
		const result = await this.evidencesService.deleteEvidence(
			id,
			deleteShared,
			user,
			authCode,
		);
		return res.status(HttpStatus.OK).json(result);
	}
}
