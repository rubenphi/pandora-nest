import {
	Body,
	Controller,
	Delete,
	Get,
	Param,
	ParseIntPipe,
	Patch,
	Post,
	Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Auth, User } from 'src/common/decorators';
import { resolveUserInstituteId } from '../../common/utils/tenant.util';
import { Role, Roles } from '../auth/roles.decorator';
import { User as UserEntity } from '../users/user.entity';
import {
	AddCandidateDto,
	AssignGovernanceRoleDto,
	CastVirtualVoteDto,
	CreateElectionDto,
	ImportOmrBatchDto,
	QueryElectionsDto,
	UpdateCandidateDto,
	UpdateElectionDto,
	UpdateElectionScheduleDto,
} from './dto';
import { ElectionsService } from './elections.service';

@ApiTags('elections')
@Controller('elections')
export class ElectionsController {
	constructor(private readonly electionsService: ElectionsService) {}

	@Auth()
	@Get('catalog')
	@ApiOperation({ summary: 'Obtener catálogo de cargos de gobierno escolar' })
	getCatalog() {
		return this.electionsService.getCatalog();
	}

	@Auth()
	@Get('years')
	@ApiOperation({ summary: 'Listar años disponibles con elecciones o cargos' })
	getYears(
		@User() user: UserEntity,
		@Query('instituteId') instituteId?: string,
	) {
		const validInstId = resolveUserInstituteId(user, instituteId);
		return this.electionsService.getAvailableYears(validInstId);
	}

	@Auth()
	@Get('students')
	@ApiOperation({
		summary: 'Buscar estudiantes matriculados filtrando por sede, grado o curso',
	})
	searchStudents(
		@User() user: UserEntity,
		@Query('instituteId') instituteId?: string,
		@Query('year') year?: string,
		@Query('sedeId') sedeId?: string,
		@Query('educationGradeLevelId') educationGradeLevelId?: string,
		@Query('courseId') courseId?: string,
	) {
		const validInstId = resolveUserInstituteId(user, instituteId);
		return this.electionsService.searchEligibleStudents({
			instituteId: validInstId,
			year: year ? Number(year) : undefined,
			sedeId: sedeId ? Number(sedeId) : undefined,
			educationGradeLevelId: educationGradeLevelId
				? Number(educationGradeLevelId)
				: undefined,
			courseId: courseId ? Number(courseId) : undefined,
		});
	}

	@Roles(
		Role.Admin,
		Role.Director,
		Role.Coordinator,
		Role.Teacher,
		Role.DirectorCurso,
	)
	@Auth()
	@Post()
	@ApiOperation({ summary: 'Crear una elección escolar o interna de curso' })
	create(@Body() dto: CreateElectionDto, @User() user: UserEntity) {
		return this.electionsService.createElection(dto, user);
	}

	@Auth()
	@Get()
	@ApiOperation({ summary: 'Listar elecciones' })
	findAll(@Query() query: QueryElectionsDto) {
		return this.electionsService.findAll(query);
	}

	@Auth()
	@Get('eligible')
	@ApiOperation({
		summary: 'Listar elecciones abiertas en las que el usuario puede votar según su alcance',
	})
	findEligible(@User() user: UserEntity, @Query() query: QueryElectionsDto) {
		return this.electionsService.findEligibleForUser(user, query);
	}

	@Auth()
	@Get('governance-roles/me')
	@ApiOperation({ summary: 'Obtener cargos estudiantiles del usuario actual' })
	getMyRoles(@User() user: UserEntity, @Query('year') year?: string) {
		return this.electionsService.getStudentGovernanceRoles(
			user.id,
			year ? Number(year) : undefined,
		);
	}

	@Auth()
	@Get('governance-roles/institute/:instituteId')
	@ApiOperation({
		summary: 'Listar cargos estudiantiles activos de una institución',
	})
	getInstituteRoles(
		@Param('instituteId', ParseIntPipe) instituteId: number,
		@User() user: UserEntity,
		@Query('year') year?: string,
	) {
		const validInstId = resolveUserInstituteId(user, instituteId);
		return this.electionsService.getInstituteGovernanceRoles(
			validInstId,
			year ? Number(year) : undefined,
		);
	}

	@Roles(
		Role.Admin,
		Role.Director,
		Role.Coordinator,
		Role.Teacher,
		Role.DirectorCurso,
	)
	@Auth()
	@Post('governance-roles')
	@ApiOperation({
		summary: 'Designar manualmente un cargo o monitoría estudiantil',
	})
	assignRole(@Body() dto: AssignGovernanceRoleDto, @User() user: UserEntity) {
		return this.electionsService.assignGovernanceRole(dto, user);
	}

	@Roles(
		Role.Admin,
		Role.Director,
		Role.Coordinator,
		Role.Teacher,
		Role.DirectorCurso,
	)
	@Auth()
	@Delete('governance-roles/:id')
	@ApiOperation({ summary: 'Revocar un cargo o monitoría estudiantil' })
	revokeRole(
		@Param('id', ParseIntPipe) id: number,
		@User() user: UserEntity,
	) {
		return this.electionsService.revokeGovernanceRole(id, user);
	}

	@Auth()
	@Get(':id')
	@ApiOperation({ summary: 'Obtener detalle de una elección' })
	findOne(@Param('id', ParseIntPipe) id: number) {
		return this.electionsService.findOne(id);
	}

	@Roles(
		Role.Admin,
		Role.Director,
		Role.Coordinator,
		Role.Teacher,
		Role.DirectorCurso,
	)
	@Auth()
	@Post(':id/candidates')
	@ApiOperation({ summary: 'Agregar candidato a una elección' })
	addCandidate(
		@Param('id', ParseIntPipe) id: number,
		@Body() dto: AddCandidateDto,
		@User() user: UserEntity,
	) {
		return this.electionsService.addCandidate(id, dto, user);
	}

	@Roles(
		Role.Admin,
		Role.Director,
		Role.Coordinator,
		Role.Teacher,
		Role.DirectorCurso,
	)
	@Auth()
	@Patch(':id/candidates/:candidateId')
	@ApiOperation({ summary: 'Editar una candidatura antes de cerrar la elección' })
	updateCandidate(
		@Param('id', ParseIntPipe) id: number,
		@Param('candidateId', ParseIntPipe) candidateId: number,
		@Body() dto: UpdateCandidateDto,
		@User() user: UserEntity,
	) {
		return this.electionsService.updateCandidate(id, candidateId, dto, user);
	}

	@Roles(
		Role.Admin,
		Role.Director,
		Role.Coordinator,
		Role.Teacher,
		Role.DirectorCurso,
	)
	@Auth()
	@Delete(':id/candidates/:candidateId')
	@ApiOperation({ summary: 'Eliminar una candidatura antes de cerrar la elección' })
	removeCandidate(
		@Param('id', ParseIntPipe) id: number,
		@Param('candidateId', ParseIntPipe) candidateId: number,
		@User() user: UserEntity,
	) {
		return this.electionsService.removeCandidate(id, candidateId, user);
	}

	@Roles(
		Role.Admin,
		Role.Director,
		Role.Coordinator,
		Role.Teacher,
		Role.DirectorCurso,
	)
	@Auth()
	@Patch(':id/schedule')
	@ApiOperation({ summary: 'Actualizar fecha y hora de apertura/cierre' })
	updateSchedule(
		@Param('id', ParseIntPipe) id: number,
		@Body() dto: UpdateElectionScheduleDto,
		@User() user: UserEntity,
	) {
		return this.electionsService.updateSchedule(id, dto, user);
	}

	@Roles(
		Role.Admin,
		Role.Director,
		Role.Coordinator,
		Role.Teacher,
		Role.DirectorCurso,
	)
	@Auth()
	@Patch(':id')
	@ApiOperation({ summary: 'Editar datos de una elección antes de cerrarla' })
	update(
		@Param('id', ParseIntPipe) id: number,
		@Body() dto: UpdateElectionDto,
		@User() user: UserEntity,
	) {
		return this.electionsService.updateElection(id, dto, user);
	}

	@Roles(
		Role.Admin,
		Role.Director,
		Role.Coordinator,
		Role.Teacher,
		Role.DirectorCurso,
	)
	@Auth()
	@Patch(':id/open')
	@ApiOperation({ summary: 'Abrir elección para votación' })
	open(
		@Param('id', ParseIntPipe) id: number,
		@User() user: UserEntity,
	) {
		return this.electionsService.openElection(id, user);
	}

	@Roles(
		Role.Admin,
		Role.Director,
		Role.Coordinator,
		Role.Teacher,
		Role.DirectorCurso,
	)
	@Auth()
	@Patch(':id/reopen')
	@ApiOperation({ summary: 'Reabrir una elección cerrada por error' })
	reopen(
		@Param('id', ParseIntPipe) id: number,
		@User() user: UserEntity,
	) {
		return this.electionsService.reopenElection(id, user);
	}

	@Roles(
		Role.Admin,
		Role.Director,
		Role.Coordinator,
		Role.Teacher,
		Role.DirectorCurso,
	)
	@Auth()
	@Patch(':id/close')
	@ApiOperation({
		summary: 'Cerrar elección, consolidar escrutinio y asignar rol ganador',
	})
	close(
		@Param('id', ParseIntPipe) id: number,
		@User() user: UserEntity,
	) {
		return this.electionsService.closeElection(id, user);
	}

	@Auth()
	@Get(':id/my-vote')
	@ApiOperation({ summary: 'Verificar si el usuario actual ya votó' })
	hasVoted(
		@Param('id', ParseIntPipe) id: number,
		@User() user: UserEntity,
	) {
		return this.electionsService.hasVoted(id, user.id);
	}

	@Auth()
	@Post(':id/vote')
	@ApiOperation({ summary: 'Emitir voto virtual secreto' })
	castVote(
		@Param('id', ParseIntPipe) id: number,
		@Body() dto: CastVirtualVoteDto,
		@User() user: UserEntity,
	) {
		return this.electionsService.castVirtualVote(id, dto, user);
	}

	@Roles(
		Role.Admin,
		Role.Director,
		Role.Coordinator,
		Role.Teacher,
		Role.DirectorCurso,
	)
	@Auth()
	@Post(':id/omr-batch')
	@ApiOperation({ summary: 'Importar lote de papeletas OMR' })
	importOmrBatch(
		@Param('id', ParseIntPipe) id: number,
		@Body() dto: ImportOmrBatchDto,
		@User() user: UserEntity,
	) {
		return this.electionsService.importOmrBatch(id, dto, user);
	}

	@Auth()
	@Get(':id/results')
	@ApiOperation({ summary: 'Consultar escrutinio consolidado (virtual + OMR)' })
	getResults(@Param('id', ParseIntPipe) id: number) {
		return this.electionsService.getResults(id);
	}
}
