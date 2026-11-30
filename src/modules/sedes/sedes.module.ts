import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Course } from '../courses/course.entity';
import { Institute } from '../institutes/institute.entity';
import { SedesController } from './sedes.controller';
import { Sede } from './sede.entity';
import { SedesService } from './sedes.service';

@Module({
	imports: [TypeOrmModule.forFeature([Sede, Institute, Course])],
	providers: [SedesService],
	controllers: [SedesController],
	exports: [SedesService],
})
export class SedesModule {}
