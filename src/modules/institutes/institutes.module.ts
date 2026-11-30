import { Module } from '@nestjs/common';
import { InstitutesService } from './institutes.service';
import { InstitutesController } from './institutes.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Institute } from './institute.entity';
import { Course } from '../courses/course.entity';
import { User } from '../users/user.entity';
import { UserToCourse } from '../users/userToCourse.entity';
import { BrandingAudit } from './branding-audit.entity';
import { InstituteBrandingService } from './institute-branding.service';
import { FilesModule } from '../files/files.module';

@Module({
	imports: [
		TypeOrmModule.forFeature([
			Institute,
			Course,
			User,
			UserToCourse,
			BrandingAudit,
		]),
		FilesModule,
	],
	providers: [InstitutesService, InstituteBrandingService],
	controllers: [InstitutesController],
	exports: [InstitutesService, InstituteBrandingService],
})
export class InstitutesModule {}
