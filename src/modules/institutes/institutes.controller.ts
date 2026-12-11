import {
	BadRequestException,
	Body,
	Controller,
	Delete,
	Get,
	Param,
	Patch,
	Post,
	Put,
	Query,
	UploadedFile,
	UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';

import { Institute } from './institute.entity';
import { Lesson } from '../lessons/lesson.entity';
import { InstitutesService } from './institutes.service';
import { InstituteBrandingService } from './institute-branding.service';
import { BrandingAssetType, BrandingConfig } from './branding.interface';
import {
	CreateInstituteDto,
	UpdateInstituteDto,
	QueryInstituteDto,
	UpdateBrandingDto,
} from './dto';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Auth, User } from 'src/common/decorators';
import { Course } from '../courses/course.entity';
import { Group } from '../groups/group.entity';
import { Role, Roles } from '../auth/roles.decorator';
import { User as UserEntity } from '../users/user.entity';
import { QueryUsersOfCourseDto } from '../courses/dto/query-user.dto';

@ApiTags('Institutes Routes')
@Controller('institutes')
export class InstitutesController {
	constructor(
		private readonly instituteService: InstitutesService,
		private readonly brandingService: InstituteBrandingService,
	) {}

	@Auth()
	@Get()
	@ApiOperation({ summary: 'Get all institutes' })
	@ApiResponse({ status: 200, description: 'Return all institutes.' })
	getInstitutes(
		@Query() queryInstitute: QueryInstituteDto,
	): Promise<Institute[]> {
		return this.instituteService.getInstitutes(queryInstitute);
	}
	@Roles(Role.SuperAdmin)
	@Auth()
	@Get('platform/overview')
	@ApiOperation({ summary: 'Platform overview of all institutes (SuperAdmin only)' })
	getPlatformOverview() {
		return this.instituteService.getPlatformOverview();
	}

	@Roles(Role.SuperAdmin)
	@Auth()
	@Post('platform/create')
	@ApiOperation({ summary: 'Create institute and initial admin (SuperAdmin only)' })
	createInstituteWithAdmin(@Body() body: any, @User() user: UserEntity) {
		return this.instituteService.createInstituteWithAdmin(body, user);
	}

	@Roles(Role.SuperAdmin)
	@Auth()
	@Patch('platform/:id')
	@ApiOperation({ summary: 'Update institute from platform console (SuperAdmin only)' })
	updateInstituteFromPlatform(
		@Param('id') id: number,
		@Body() institute: UpdateInstituteDto,
		@User() user: UserEntity,
	) {
		return this.instituteService.updateInstitute(Number(id), institute, user);
	}

	@Roles(Role.SuperAdmin)
	@Auth()
	@Get('platform/:id/admins')
	@ApiOperation({ summary: 'List admins and directors of an institute (SuperAdmin only)' })
	getInstituteAdmins(@Param('id') id: number) {
		return this.instituteService.getPlatformInstituteAdmins(Number(id));
	}

	@Roles(Role.SuperAdmin)
	@Auth()
	@Post('platform/:id/admins')
	@ApiOperation({ summary: 'Create an admin or director for an institute (SuperAdmin only)' })
	createInstituteAdmin(@Param('id') id: number, @Body() body: any) {
		return this.instituteService.createPlatformInstituteAdmin(Number(id), body);
	}

	@Auth()
	@Get(':id')
	@ApiOperation({ summary: 'Get an institute by id' })
	@ApiResponse({ status: 200, description: 'Return an institute.' })
	@ApiResponse({ status: 404, description: 'Institute not found.' })
	getInstitute(@Param('id') id: number): Promise<Institute> {
		return this.instituteService.getInstitute(id);
	}
	@Auth()
	@Post()
	@ApiOperation({ summary: 'Create an institute' })
	@ApiResponse({ status: 201, description: 'The institute has been successfully created.' })
	@ApiResponse({ status: 403, description: 'Forbidden.' })
	createInstitute(
		@Body() institute: CreateInstituteDto,
		@User() user: UserEntity,
	): Promise<Institute> {
		return this.instituteService.createInstitute(institute, user);
	}
	@Roles(Role.Admin, Role.Director)
	@Auth()
	@Patch(':id')
	@ApiOperation({ summary: 'Update an institute' })
	@ApiResponse({ status: 200, description: 'The institute has been successfully updated.' })
	@ApiResponse({ status: 404, description: 'Institute not found.' })
	updateInstitute(
		@Param('id') id: number,
		@Body() institute: UpdateInstituteDto,
		@User() user: UserEntity,
	): Promise<Institute> {
		return this.instituteService.updateInstitute(id, institute, user);
	}
	@Roles(Role.Admin)
	@Auth()
	@Delete(':id')
	@ApiOperation({ summary: 'Delete an institute' })
	@ApiResponse({ status: 200, description: 'The institute has been successfully deleted.' })
	@ApiResponse({ status: 404, description: 'Institute not found.' })
	deleteInstitute(@Param('id') id: number): Promise<void> {
		return this.instituteService.deleteInstitute(id);
	}
	@Auth()
	@Get(':id/lessons')
	@ApiOperation({ summary: 'Get lessons by institute' })
	@ApiResponse({ status: 200, description: 'Return lessons.' })
	@ApiResponse({ status: 404, description: 'Institute not found.' })
	getLessonsByInstitute(
		@Param('id') id: number,
		@User() user: UserEntity,
	): Promise<Lesson[]> {
		return this.instituteService.getLessonsByInstitute(id, user);
	}
	@Auth()
	@Get(':id/courses')
	@ApiOperation({ summary: 'Get courses by institute' })
	@ApiResponse({ status: 200, description: 'Return courses.' })
	@ApiResponse({ status: 404, description: 'Institute not found.' })
	getCoursesByInstitute(
		@Param('id') id: number,
		@User() user: UserEntity,
	): Promise<Course[]> {
		return this.instituteService.getCoursesByInstitute(id, user);
	}

	@Auth()
	@Get(':id/usersNoCourse')
	@ApiOperation({ summary: 'Get users without course by institute' })
	@ApiResponse({ status: 200, description: 'Return users.' })
	@ApiResponse({ status: 404, description: 'Institute not found.' })
	getUsersWhithoutCourse(
		@Param('id') id: number,
		@User() user: UserEntity,
		@Query() queryUser: QueryUsersOfCourseDto,
	): Promise<any> {
		return this.instituteService.getUsersWhithoutCourse(id, user, queryUser);
	}

	@Auth()
	@Get(':id/groups')
	@ApiOperation({ summary: 'Get groups by institute' })
	@ApiResponse({ status: 200, description: 'Return groups.' })
	@ApiResponse({ status: 404, description: 'Institute not found.' })
	getGroupsByInstitute(
		@Param('id') id: number,
		@User() user: UserEntity,
	): Promise<Group[]> {
		return this.instituteService.getGroupsByInstitute(id, user);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator)
	@Auth()
	@Get(':id/branding')
	@ApiOperation({ summary: 'Get institutional branding (local assets only)' })
	getBranding(
		@Param('id') id: number,
		@User() user: UserEntity,
	): Promise<{ config: BrandingConfig; assets: Record<string, string | null> }> {
		return this.brandingService.getBranding(id, user);
	}

	@Roles(Role.Admin, Role.Director)
	@Auth()
	@Put(':id/branding')
	@ApiOperation({ summary: 'Update institutional branding' })
	updateBranding(
		@Param('id') id: number,
		@Body() dto: UpdateBrandingDto,
		@User() user: UserEntity,
	): Promise<{ config: BrandingConfig; assets: Record<string, string | null> }> {
		return this.brandingService.updateBranding(id, dto, user);
	}

	@Roles(Role.Admin, Role.Director)
	@Auth()
	@UseInterceptors(
		FileInterceptor('file', {
			storage: memoryStorage(),
			limits: { fileSize: 2 * 1024 * 1024 },
			fileFilter: (_req, file, cb) => {
				if (!['image/png', 'image/jpeg'].includes(file.mimetype)) {
					cb(new BadRequestException('Only PNG or JPEG images are allowed'), false);
					return;
				}
				cb(null, true);
			},
		}),
	)
	@Post(':id/branding/assets/:tipo')
	@ApiOperation({ summary: 'Upload a local branding image (max 2 MB)' })
	uploadBrandingAsset(
		@Param('id') id: number,
		@Param('tipo') tipo: string,
		@UploadedFile() file: Express.Multer.File,
		@User() user: UserEntity,
	): Promise<{ config: BrandingConfig; assets: Record<string, string | null> }> {
		const permitidos: BrandingAssetType[] = [
			'logo',
			'watermark',
			'signatureRector',
			'signatureDirector',
		];
		if (!permitidos.includes(tipo as BrandingAssetType)) {
			throw new BadRequestException('Unknown branding asset type');
		}
		return this.brandingService.uploadAsset(id, tipo as BrandingAssetType, file, user);
	}

	@Roles(Role.Admin, Role.Director)
	@Auth()
	@Delete(':id/branding/assets/:tipo')
	@ApiOperation({ summary: 'Remove a local branding image' })
	deleteBrandingAsset(
		@Param('id') id: number,
		@Param('tipo') tipo: string,
		@User() user: UserEntity,
	): Promise<{ config: BrandingConfig; assets: Record<string, string | null> }> {
		const permitidos: BrandingAssetType[] = [
			'logo',
			'watermark',
			'signatureRector',
			'signatureDirector',
		];
		if (!permitidos.includes(tipo as BrandingAssetType)) {
			throw new BadRequestException('Unknown branding asset type');
		}
		return this.brandingService.deleteAsset(id, tipo as BrandingAssetType, user);
	}
}
