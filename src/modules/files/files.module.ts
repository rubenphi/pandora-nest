import { Module } from '@nestjs/common';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';
import { MulterModule } from '@nestjs/platform-express';
import { CloudStorageService } from '../../common/services/cloud-storage.service';

@Module({
	imports: [
		MulterModule.registerAsync({
			useClass: FilesService,
		}),
	],
	controllers: [FilesController],
	providers: [FilesService, CloudStorageService],
	exports: [FilesService, CloudStorageService],
})
export class FilesModule {}
