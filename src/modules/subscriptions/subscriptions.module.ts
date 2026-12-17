import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SyncFileManifest } from '../sync/entities/sync-file-manifest.entity';
import { User } from '../users/user.entity';
import { InstituteSubscription } from './entities/institute-subscription.entity';
import { PrivacyController, SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';

@Global()
@Module({
	imports: [TypeOrmModule.forFeature([InstituteSubscription, SyncFileManifest, User])],
	controllers: [SubscriptionsController, PrivacyController],
	providers: [SubscriptionsService],
	exports: [SubscriptionsService],
})
export class SubscriptionsModule {}
