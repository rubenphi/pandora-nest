import { Module } from '@nestjs/common';
import { CloudStorageService } from '../../common/services/cloud-storage.service';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';

@Module({
	controllers: [AiController],
	providers: [AiService, CloudStorageService],
	exports: [AiService],
})
export class AiModule {}
