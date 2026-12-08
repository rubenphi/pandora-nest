import {
	Body,
	Controller,
	Get,
	Param,
	ParseIntPipe,
	Patch,
	Post,
	Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ObservationsService } from './observations.service';
import {
	CloseObservationDto,
	CreateObservationDto,
	QueryObservationDto,
	SaveDescargoDto,
	UpdateObservationDto,
} from './dto/observations.dto';
import { Auth, User } from 'src/common/decorators';
import { Roles, Role } from '../auth/roles.decorator';
import { User as UserEntity } from '../users/user.entity';

const ROLES_STAFF = [
	Role.Admin,
	Role.Director,
	Role.Coordinator,
	Role.Teacher,
];
const ROLES_STUDENT = [Role.Student, Role.User];
const ROLES_GUARDIAN = [Role.Guardian];

@ApiTags('observations')
@Controller('observations')
export class ObservationsController {
	constructor(private readonly observationsService: ObservationsService) {}

	@Roles(...ROLES_STAFF, ...ROLES_STUDENT, ...ROLES_GUARDIAN)
	@Auth()
	@Get()
	@ApiOperation({ summary: 'Listar observaciones con filtros' })
	findAll(
		@Query() query: QueryObservationDto,
		@User() user: UserEntity,
	) {
		return this.observationsService.findAll(query, user);
	}

	@Roles(...ROLES_STAFF, ...ROLES_STUDENT, ...ROLES_GUARDIAN)
	@Auth()
	@Get(':id')
	@ApiOperation({ summary: 'Obtener una observación por ID' })
	findOne(
		@Param('id', ParseIntPipe) id: number,
		@User() user: UserEntity,
	) {
		return this.observationsService.findOne(id, user);
	}

	@Roles(...ROLES_STAFF)
	@Auth()
	@Post()
	@ApiOperation({ summary: 'Crear una observación' })
	create(
		@Body() dto: CreateObservationDto,
		@User() user: UserEntity,
	) {
		return this.observationsService.create(dto, user);
	}

	@Roles(...ROLES_STAFF)
	@Auth()
	@Patch(':id')
	@ApiOperation({ summary: 'Editar una observación abierta o en seguimiento' })
	update(
		@Param('id', ParseIntPipe) id: number,
		@Body() dto: UpdateObservationDto,
		@User() user: UserEntity,
	) {
		return this.observationsService.update(id, dto, user);
	}

	@Roles(...ROLES_STAFF, ...ROLES_STUDENT)
	@Auth()
	@Post(':id/descargo')
	@ApiOperation({
		summary: 'Registrar o corregir descargos y compromisos',
	})
	saveDescargo(
		@Param('id', ParseIntPipe) id: number,
		@Body() dto: SaveDescargoDto,
		@User() user: UserEntity,
	) {
		return this.observationsService.saveDescargo(id, dto, user);
	}

	@Roles(...ROLES_STAFF)
	@Auth()
	@Post(':id/cerrar')
	@ApiOperation({ summary: 'Cerrar el caso registrando el resultado obtenido' })
	close(
		@Param('id', ParseIntPipe) id: number,
		@Body() dto: CloseObservationDto,
		@User() user: UserEntity,
	) {
		return this.observationsService.close(id, dto, user);
	}
}
