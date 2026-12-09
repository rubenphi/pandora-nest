import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ActivityEvidence } from './activity-evidence.entity';
import { ActivityEvidencesService } from './activity-evidences.service';
import { ActivityEvidencesController } from './activity-evidences.controller';
import { Activity } from '../activities/activity.entity';
import { Grade } from '../grades/grade.entity';
import { StudentCriterionScore } from '../student-criterion-scores/student-criterion-score.entity';
import { Invitation } from '../invitations/invitation.entity';
import { User } from '../users/user.entity';
import { Group } from '../groups/group.entity';
import { UserToGroup } from '../users/userToGroup.entity';
import { InvitationsModule } from '../invitations/invitations.module';
import { CloudStorageService } from '../../common/services/cloud-storage.service';

@Module({
	imports: [
		InvitationsModule,
		TypeOrmModule.forFeature([
			ActivityEvidence,
			Activity,
			Grade,
			StudentCriterionScore,
			Invitation,
			User,
			Group,
			UserToGroup,
		]),
	],
	providers: [ActivityEvidencesService, CloudStorageService],
	controllers: [ActivityEvidencesController],
	exports: [ActivityEvidencesService],
})
export class ActivityEvidencesModule {}
