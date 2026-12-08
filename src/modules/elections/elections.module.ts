import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Course } from '../courses/course.entity';
import { User } from '../users/user.entity';
import { UserToCourse } from '../users/userToCourse.entity';
import { ElectionsController } from './elections.controller';
import { ElectionsService } from './elections.service';
import { ElectionBallot } from './entities/election-ballot.entity';
import { ElectionCandidate } from './entities/election-candidate.entity';
import { ElectionVoterRegistry } from './entities/election-voter-registry.entity';
import { Election } from './entities/election.entity';
import { GovernanceRoleCatalog } from './entities/governance-role-catalog.entity';
import { StudentGovernanceRole } from './entities/student-governance-role.entity';

@Module({
	imports: [
		TypeOrmModule.forFeature([
			GovernanceRoleCatalog,
			Election,
			ElectionCandidate,
			ElectionVoterRegistry,
			ElectionBallot,
			StudentGovernanceRole,
			UserToCourse,
			User,
			Course,
		]),
	],
	controllers: [ElectionsController],
	providers: [ElectionsService],
	exports: [ElectionsService],
})
export class ElectionsModule {}
