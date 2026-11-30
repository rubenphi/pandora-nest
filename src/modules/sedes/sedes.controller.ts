import {
	Body,
	Controller,
	Delete,
	Get,
	Param,
	Patch,
	Post,
	Query,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

import { Auth, User } from 'src/common/decorators';
import { Role, Roles } from '../auth/roles.decorator';
import { User as UserEntity } from '../users/user.entity';
import { CreateSedeDto, UpdateSedeDto, QuerySedeDto } from './dto';
import { Sede } from './sede.entity';
import { SedesService } from './sedes.service';

@ApiTags('Sedes Routes')
@Controller('sedes')
export class SedesController {
	constructor(private readonly sedeService: SedesService) {}

	@Auth()
	@Get()
	@ApiOperation({ summary: 'Get all sedes' })
	@ApiResponse({ status: 200, description: 'Return all sedes.' })
	getSedes(
		@Query() querySede: QuerySedeDto,
		@User() user: UserEntity,
	): Promise<Sede[]> {
		return this.sedeService.getSedes(querySede, user);
	}

	@Auth()
	@Get(':id')
	@ApiOperation({ summary: 'Get a sede by id' })
	@ApiResponse({ status: 200, description: 'Return a sede.' })
	@ApiResponse({ status: 404, description: 'Sede not found.' })
	getSede(@Param('id') id: number, @User() user: UserEntity): Promise<Sede> {
		return this.sedeService.getSede(id, user);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator)
	@Auth()
	@Post()
	@ApiOperation({ summary: 'Create a sede' })
	@ApiResponse({
		status: 201,
		description: 'The sede has been successfully created.',
	})
	@ApiResponse({ status: 403, description: 'Forbidden.' })
	createSede(
		@Body() sede: CreateSedeDto,
		@User() user: UserEntity,
	): Promise<Sede> {
		return this.sedeService.createSede(sede, user);
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator)
	@Auth()
	@Patch(':id')
	@ApiOperation({ summary: 'Update a sede' })
	@ApiResponse({
		status: 200,
		description: 'The sede has been successfully updated.',
	})
	@ApiResponse({ status: 404, description: 'Sede not found.' })
	updateSede(
		@Param('id') id: number,
		@Body() sede: UpdateSedeDto,
		@User() user: UserEntity,
	): Promise<Sede> {
		return this.sedeService.updateSede(id, sede, user);
	}

	@Roles(Role.Admin, Role.Director)
	@Auth()
	@Delete(':id')
	@ApiOperation({ summary: 'Delete a sede (logical delete)' })
	@ApiResponse({
		status: 200,
		description: 'The sede has been successfully deleted.',
	})
	@ApiResponse({ status: 404, description: 'Sede not found.' })
	deleteSede(@Param('id') id: number, @User() user: UserEntity): Promise<void> {
		return this.sedeService.deleteSede(id, user);
	}
}
