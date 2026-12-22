import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Institute } from '../institutes/institute.entity';
import { SyncFileManifest } from '../sync/entities/sync-file-manifest.entity';
import { User } from '../users/user.entity';
import { InstituteSubscription } from './entities/institute-subscription.entity';
import { PaymentTransaction } from './entities/payment-transaction.entity';
import { PromoCodeRedemption } from './entities/promo-code-redemption.entity';
import { PromoCode } from './entities/promo-code.entity';
import { PrivacyController, SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';

@Global()
@Module({
	imports: [
		TypeOrmModule.forFeature([
			InstituteSubscription,
			PromoCode,
			PromoCodeRedemption,
			PaymentTransaction,
			Institute,
			SyncFileManifest,
			User,
		]),
	],
	controllers: [SubscriptionsController, PrivacyController],
	providers: [SubscriptionsService],
	exports: [SubscriptionsService],
})
export class SubscriptionsModule {}
