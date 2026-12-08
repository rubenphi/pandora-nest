import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Observation } from './observation.entity';
import { ObservationDescargo } from './descargo.entity';
import { ObservationsService } from './observations.service';
import { ObservationsController } from './observations.controller';
import { Area } from '../areas/area.entity';
import { Course } from '../courses/course.entity';
import { User } from '../users/user.entity';
import { UserGuardian } from '../users/user-guardian.entity';
import { Invitation } from '../invitations/invitation.entity';
import { InvitationsModule } from '../invitations/invitations.module';

@Module({
	imports: [
		InvitationsModule,
		TypeOrmModule.forFeature([
			Observation,
			ObservationDescargo,
			Area,
			Course,
			User,
			UserGuardian,
			Invitation,
		]),
	],
	controllers: [ObservationsController],
	providers: [ObservationsService],
	exports: [ObservationsService],
})
export class ObservationsModule {}
