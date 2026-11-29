import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InvitationsService } from './invitations.service';
import { InvitationsController } from './invitations.controller';
import { Institute } from '../institutes/institute.entity';
import { User } from '../users/user.entity';
import { Invitation } from './invitation.entity';
import { InvitationAudit } from './invitation-audit.entity';
import { FixedOrderGrant } from './fixed-order-grant.entity';

@Module({
	imports: [
		TypeOrmModule.forFeature([
			Invitation,
			Institute,
			User,
			InvitationAudit,
			FixedOrderGrant,
		]),
	],
	controllers: [InvitationsController],
	providers: [InvitationsService],
	exports: [InvitationsService],
})
export class InvitationsModule {}
