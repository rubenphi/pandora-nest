import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
	NetworkDiscoveryService,
	NodeRole,
} from '../../common/services/network-discovery.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@ApiTags('Network')
@Controller('api/network')
export class NetworkController {
	constructor(private readonly networkDiscovery: NetworkDiscoveryService) {}

	@Get('info')
	getNetworkInfo(@Query('port') port?: string) {
		return this.networkDiscovery.getServerNetworkInfo(port || process.env.PORT || 3000);
	}

	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard)
	@Get('discover')
	async discoverServers(@Query('timeout') timeout?: string) {
		const servers = await this.networkDiscovery.discoverLanServers(
			timeout ? Number(timeout) : 2200,
		);
		return { servers };
	}

	@ApiBearerAuth()
	@UseGuards(JwtAuthGuard)
	@Post('mode')
	setNodeMode(@Body() body: { nodeRole: NodeRole }) {
		const role: NodeRole =
			body?.nodeRole === 'lan_server' || body?.nodeRole === 'cloud_server'
				? body.nodeRole
				: 'standalone';
		this.networkDiscovery.setNodeRole(role);
		return this.networkDiscovery.getServerNetworkInfo(process.env.PORT || 3000);
	}
}
