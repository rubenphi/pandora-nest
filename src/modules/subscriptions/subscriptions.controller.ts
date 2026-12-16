import {
	Body,
	Controller,
	Get,
	Param,
	ParseIntPipe,
	Patch,
	Post,
	Req,
	UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { SubscriptionsService } from './subscriptions.service';
import { BillingProvider, SubscriptionStatus } from './entities/institute-subscription.entity';

@Controller('api/subscriptions')
export class SubscriptionsController {
	constructor(private readonly subscriptionsService: SubscriptionsService) {}

	@Get('catalog')
	getCatalog() {
		return this.subscriptionsService.getCatalog();
	}

	@UseGuards(AuthGuard('jwt'))
	@Get('current')
	async getCurrent(@Req() req: any) {
		const instituteId =
			Number(req.headers?.['x-institute-id']) ||
			Number(req.user?.institute?.id) ||
			Number(req.user?.instituteId) ||
			1;
		return this.subscriptionsService.getEntitlements(instituteId);
	}

	@UseGuards(AuthGuard('jwt'))
	@Post('verify-playstore')
	async verifyPlayStore(
		@Req() req: any,
		@Body()
		body: {
			productId: string;
			purchaseToken: string;
			ownerEmail?: string;
			periodMonths?: number;
		},
	) {
		const instituteId =
			Number(req.headers?.['x-institute-id']) ||
			Number(req.user?.institute?.id) ||
			Number(req.user?.instituteId) ||
			1;
		return this.subscriptionsService.verifyPlayStorePurchase(instituteId, body);
	}

	@UseGuards(AuthGuard('jwt'))
	@Patch(':instituteId/plan')
	async updatePlan(
		@Param('instituteId', ParseIntPipe) instituteId: number,
		@Body()
		body: {
			planCode: string;
			status?: SubscriptionStatus;
			billingProvider?: BillingProvider;
			periodMonths?: number;
			extraStorageGb?: number;
			ownerEmail?: string;
		},
	) {
		return this.subscriptionsService.updatePlan(instituteId, body);
	}
}
