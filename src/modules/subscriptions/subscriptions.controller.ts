import {
	Body,
	Controller,
	Get,
	Header,
	Headers,
	Param,
	ParseIntPipe,
	Patch,
	Post,
	Req,
	UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Auth } from 'src/common/decorators';
import { Role, Roles } from '../auth/roles.decorator';
import { BillingProvider, SubscriptionStatus } from './entities/institute-subscription.entity';
import { PaymentBillingCycle } from './entities/payment-transaction.entity';
import { SubscriptionsService } from './subscriptions.service';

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

	@Auth()
	@Roles(Role.Admin, Role.SuperAdmin, Role.Director)
	@Post('redeem-promo')
	async redeemPromo(
		@Req() req: any,
		@Body() body: { code: string; ownerEmail?: string },
	) {
		const instituteId =
			Number(req.headers?.['x-institute-id']) ||
			Number(req.user?.institute?.id) ||
			Number(req.user?.instituteId) ||
			1;
		return this.subscriptionsService.redeemPromoCode(instituteId, body?.code, {
			userId: req.user?.id,
			ownerEmail: body?.ownerEmail || req.user?.email,
		});
	}

	@Auth()
	@Roles(Role.Admin, Role.SuperAdmin, Role.Director)
	@Post('redeem-beta')
	async redeemBeta(
		@Req() req: any,
		@Body() body: { code: string; ownerEmail?: string },
	) {
		const instituteId =
			Number(req.headers?.['x-institute-id']) ||
			Number(req.user?.institute?.id) ||
			Number(req.user?.instituteId) ||
			1;
		return this.subscriptionsService.redeemBetaCode(
			instituteId,
			body?.code,
			body?.ownerEmail || req.user?.email,
			req.user?.id,
		);
	}

	@Auth()
	@Roles(Role.SuperAdmin)
	@Get('promo-codes')
	async listPromoCodes() {
		return this.subscriptionsService.listPromoCodes();
	}

	@Auth()
	@Roles(Role.SuperAdmin)
	@Post('promo-codes')
	async createPromoCode(
		@Req() req: any,
		@Body()
		body: {
			code: string;
			planCode: string;
			durationMonths: number;
			maxUses?: number | null;
			expiresAt?: string | null;
			description?: string | null;
		},
	) {
		return this.subscriptionsService.createPromoCode(body, req.user?.id);
	}

	@Auth()
	@Roles(Role.SuperAdmin)
	@Patch('promo-codes/:id')
	async updatePromoCode(
		@Param('id', ParseIntPipe) id: number,
		@Body()
		body: {
			isActive?: boolean;
			maxUses?: number | null;
			expiresAt?: string | null;
			description?: string | null;
			durationMonths?: number;
		},
	) {
		return this.subscriptionsService.updatePromoCode(id, body);
	}

	@Auth()
	@Roles(Role.Admin, Role.SuperAdmin, Role.Director)
	@Post('wompi/checkout')
	async createWompiCheckout(
		@Req() req: any,
		@Body()
		body: {
			planCode: string;
			billingCycle?: PaymentBillingCycle;
			ownerEmail?: string;
			redirectUrl?: string;
		},
	) {
		const instituteId =
			Number(req.headers?.['x-institute-id']) ||
			Number(req.user?.institute?.id) ||
			Number(req.user?.instituteId) ||
			1;
		return this.subscriptionsService.createWompiCheckout(instituteId, {
			...body,
			ownerEmail: body?.ownerEmail || req.user?.email,
			userId: req.user?.id,
		});
	}

	@Post('wompi/webhook')
	async wompiWebhook(
		@Body() body: any,
		@Headers('x-event-checksum') headerChecksum?: string,
	) {
		return this.subscriptionsService.handleWompiWebhook(body, headerChecksum);
	}

	@Auth()
	@Get('wompi/verify/:reference')
	async verifyWompiReference(
		@Req() req: any,
		@Param('reference') reference: string,
	) {
		const instituteId =
			Number(req.headers?.['x-institute-id']) ||
			Number(req.user?.institute?.id) ||
			Number(req.user?.instituteId) ||
			1;
		return this.subscriptionsService.verifyWompiReference(instituteId, reference);
	}

	@Auth()
	@Roles(Role.Admin, Role.SuperAdmin, Role.Director)
	@Post('verify-playstore')
	async verifyPlayStore(
		@Req() req: any,
		@Body()
		body: {
			productId: string;
			purchaseToken: string;
			billingCycle?: PaymentBillingCycle;
			ownerEmail?: string;
			periodMonths?: number;
			keepUserId?: number;
		},
	) {
		const instituteId =
			Number(req.headers?.['x-institute-id']) ||
			Number(req.user?.institute?.id) ||
			Number(req.user?.instituteId) ||
			1;
		return this.subscriptionsService.verifyPlayStorePurchase(instituteId, {
			...body,
			keepUserId: body?.keepUserId ?? req.user?.id,
		});
	}

	@Post('playstore/rtdn')
	async playStoreRtdn(@Body() body: any) {
		return this.subscriptionsService.handlePlayStoreRtdn(body);
	}

	@Auth()
	@Roles(Role.SuperAdmin)
	@Get('admin/overview')
	async getAdminOverview() {
		return this.subscriptionsService.getAdminOverview();
	}

	@Auth()
	@Roles(Role.SuperAdmin)
	@Get('admin/institutes/:instituteId/users')
	async getAdminInstituteUsers(
		@Param('instituteId', ParseIntPipe) instituteId: number,
	) {
		return this.subscriptionsService.getAdminInstituteUsers(instituteId);
	}

	@Auth()
	@Roles(Role.SuperAdmin)
	@Patch('admin/institutes/:instituteId/adjust-months')
	async adminAdjustMonths(
		@Param('instituteId', ParseIntPipe) instituteId: number,
		@Body() body: { deltaMonths: number },
	) {
		return this.subscriptionsService.adminAdjustMonths(
			instituteId,
			body?.deltaMonths,
		);
	}

	@Auth()
	@Roles(Role.SuperAdmin)
	@Patch('admin/institutes/:instituteId')
	async adminUpdateSubscription(
		@Param('instituteId', ParseIntPipe) instituteId: number,
		@Body()
		body: {
			planCode?: string;
			status?: SubscriptionStatus;
			billingProvider?: BillingProvider;
			currentPeriodEnd?: string | null;
			extraStorageGb?: number;
			maxTeachersOverride?: number | null;
			maxStorageBytesOverride?: number | null;
			aiCreditsOverride?: number | null;
			aiCreditsUsed?: number;
			ownerEmail?: string | null;
			keepUserId?: number;
		},
	) {
		return this.subscriptionsService.adminUpdateSubscription(instituteId, body);
	}

	@Auth()
	@Roles(Role.SuperAdmin)
	@Patch('admin/users/:userId/status')
	async adminUpdateUserStatus(
		@Param('userId', ParseIntPipe) userId: number,
		@Body() body: { exist?: boolean; rol?: string },
	) {
		return this.subscriptionsService.adminUpdateUserStatus(userId, body);
	}

	@Auth()
	@Roles(Role.SuperAdmin)
	@Get('admin/transactions')
	async getAdminTransactions() {
		return this.subscriptionsService.getAdminTransactions();
	}

	@Auth()
	@Roles(Role.SuperAdmin)
	@Get('admin/redemptions')
	async getAdminRedemptions() {
		return this.subscriptionsService.getAdminRedemptions();
	}

	@Auth()
	@Roles(Role.Admin, Role.SuperAdmin)
	@Patch(':instituteId/plan')
	async updatePlan(
		@Param('instituteId', ParseIntPipe) instituteId: number,
		@Req() req: any,
		@Body()
		body: {
			planCode: string;
			status?: SubscriptionStatus;
			billingProvider?: BillingProvider;
			periodMonths?: number;
			extraStorageGb?: number;
			ownerEmail?: string;
			keepUserId?: number;
		},
	) {
		return this.subscriptionsService.updatePlan(instituteId, {
			...body,
			keepUserId: body?.keepUserId ?? req.user?.id,
		});
	}
}

@Controller('politica-privacidad')
export class PrivacyController {
	@Get()
	@Header('Content-Type', 'text/html; charset=utf-8')
	getPrivacyPolicy(): string {
		return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Política de Privacidad — Teke Educación</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.6; max-width: 820px; margin: 0 auto; padding: 24px 16px; color: #1e293b; background: #f8fafc; }
    main { background: #ffffff; padding: 28px; border-radius: 12px; border: 1px solid #e2e8f0; }
    h1, h2 { color: #0f172a; }
    h1 { font-size: 1.6rem; margin-top: 0; }
    h2 { font-size: 1.15rem; margin-top: 24px; }
    ul { padding-left: 20px; }
    .meta { color: #64748b; font-size: 0.9rem; }
  </style>
</head>
<body>
  <main>
    <h1>Política de Privacidad de Teke</h1>
    <p class="meta">Última actualización: diciembre de 2026 · Aplicación: <strong>Teke</strong> (<code>com.teke.educacion</code>)</p>
    <p><strong>Teke</strong> es una plataforma de gestión académica diseñada para docentes, directivos e instituciones educativas. Esta Política de Privacidad describe cómo recopilamos, usamos, almacenamos y protegemos la información cuando utilizas nuestra aplicación móvil y servicios en la nube.</p>
    <h2>1. Datos que recopilamos</h2>
    <ul>
      <li><strong>Datos de cuenta y autenticación:</strong> nombre, correo electrónico, rol institucional (docente, coordinador, administrador/rector) e identificador de institución.</li>
      <li><strong>Datos académicos:</strong> cursos, grupos, calificaciones, asistencia, observaciones, evaluaciones y reportes generados por la institución o el docente.</li>
      <li><strong>Archivos y multimedia:</strong> documentos, guías, evidencias e imágenes escaneadas (OMR / códigos QR) únicamente cuando el usuario los adjunta o escanea explícitamente.</li>
      <li><strong>Información técnica y de red local:</strong> dirección IP local en modo Servidor LAN para permitir la sincronización entre dispositivos dentro de la misma red Wi-Fi.</li>
    </ul>
    <h2>2. Permisos del dispositivo</h2>
    <ul>
      <li><strong>Cámara:</strong> utilizada exclusivamente para escanear hojas de respuesta (OMR) y códigos QR de sincronización o asistencia.</li>
      <li><strong>Almacenamiento / Archivos:</strong> utilizado para guardar respaldos locales, exportar boletines/informes y adjuntar material educativo.</li>
      <li><strong>Red local / Internet:</strong> utilizado para sincronizar datos con el servidor LAN de la institución o con la nube de Teke.</li>
    </ul>
    <h2>3. Uso de la información</h2>
    <p>Utilizamos los datos exclusivamente para proveer las funcionalidades académicas, gestionar suscripciones y brindar soporte técnico. <strong>No vendemos, alquilamos ni compartimos datos personales con terceros para fines publicitarios.</strong></p>
    <h2>4. Almacenamiento y seguridad</h2>
    <p>En modo local o Servidor LAN, los datos permanecen en el dispositivo o servidor local de la institución. En planes nube, los datos se transmiten cifrados (HTTPS) y se almacenan en Google Cloud.</p>
    <h2>5. Eliminación de cuenta y datos</h2>
    <p>Puedes solicitar la eliminación de tu cuenta y datos enviando un correo a <a href="mailto:teke.educacion.soporte@gmail.com">teke.educacion.soporte@gmail.com</a> con el asunto <strong>"Eliminación de cuenta Teke"</strong> indicando el correo registrado y la institución. Se procesará en máximo 15 días hábiles.</p>
    <h2>6. Contacto</h2>
    <p>Escríbenos a <a href="mailto:teke.educacion.soporte@gmail.com">teke.educacion.soporte@gmail.com</a>.</p>
  </main>
</body>
</html>`;
	}
}
