import {
	Controller,
	Get,
	Post,
	Body,
	Patch,
	Param,
	Delete,
	Query,
} from '@nestjs/common';
import { InvitationsService } from './invitations.service';
import { CreateInvitationDto } from './dto/create-invitation.dto';
import { UpdateInvitationDto } from './dto/update-invitation.dto';
import { ConsumeInvitationDto } from './dto/consume-invitation.dto';
import { ValidateFixedOrderDto } from './dto/validate-fixed-order.dto';
import { Auth, User } from 'src/common/decorators';
import { User as UserEntity } from '../users/user.entity';
import { ApiTags } from '@nestjs/swagger';
import { Role, Roles } from '../auth/roles.decorator';
import { QueryInvitationDto } from './dto/query-invitation.dto';

const STAFF = [Role.Admin, Role.Director, Role.Coordinator, Role.Teacher];

@ApiTags('Invitations Routes')
@Controller('invitations')
export class InvitationsController {
	constructor(private readonly invitationsService: InvitationsService) {}

	/** Consumo atómico: los flujos que validan en frontend usan este endpoint. */
	@Auth()
	@Post('consume')
	consume(
		@Body() dto: ConsumeInvitationDto,
		@User() user: UserEntity,
	) {
		return this.invitationsService.consumeCode(dto, user);
	}

	/** Validación sin consumir, usada solo para mostrar feedback inmediato. */
	@Auth()
	@Post('check')
	check(
		@Body() dto: ConsumeInvitationDto,
		@User() user: UserEntity,
	) {
		return this.invitationsService.checkCode(dto, user);
	}

	@Auth()
	@Post('fixed-order/validate')
	validateFixedOrder(
		@Body() dto: ValidateFixedOrderDto,
		@User() user: UserEntity,
	) {
		return this.invitationsService.validateFixedOrder(dto, user);
	}

	@Roles(Role.Admin)
	@Auth()
	@Get('assignable-users')
	getAssignableUsers() {
		return this.invitationsService.getAssignableUsers();
	}

	@Roles(Role.Admin, Role.Director, Role.Coordinator)
	@Auth()
	@Get('audit')
	findAudit(@User() user: UserEntity) {
		return this.invitationsService.findAudit(user);
	}

	@Roles(...STAFF)
	@Auth()
	@Post()
	create(
		@Body() createInvitationDto: CreateInvitationDto,
		@User() user: UserEntity,
	) {
		return this.invitationsService.create(createInvitationDto, user);
	}

	@Roles(...STAFF)
	@Auth()
	@Get()
	findAll(
		@Query() queryInvitationDto: QueryInvitationDto,
		@User() user: UserEntity,
	) {
		return this.invitationsService.findAll(queryInvitationDto, user);
	}

	@Roles(...STAFF)
	@Auth()
	@Post(':id/reactivate')
	reactivate(@Param('id') id: number, @User() user: UserEntity) {
		return this.invitationsService.reactivate(id, user);
	}

	@Roles(...STAFF)
	@Auth()
	@Get(':id')
	findOne(@Param('id') id: number, @User() user: UserEntity) {
		return this.invitationsService.findOne(id, user);
	}

	@Roles(...STAFF)
	@Auth()
	@Patch(':id')
	update(
		@Param('id') id: number,
		@Body() updateInvitationDto: UpdateInvitationDto,
		@User() user: UserEntity,
	) {
		return this.invitationsService.update(id, updateInvitationDto, user);
	}

	@Roles(...STAFF)
	@Auth()
	@Delete(':id')
	remove(@Param('id') id: number, @User() user: UserEntity) {
		return this.invitationsService.remove(id, user);
	}
}
