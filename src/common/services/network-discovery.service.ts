import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import * as os from 'os';
import { getLocalDeviceId } from '../utils/device-id.util';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const multicastDns = require('multicast-dns');

export type NodeRole = 'standalone' | 'lan_server' | 'cloud_server';

export interface DiscoveredLanServer {
	name: string;
	ip: string;
	port: number;
	url: string;
	deviceId?: string;
	instituteId?: number | null;
	discoveredAt: string;
}

const SERVICE_TYPE = '_pandora._tcp.local';
const SERVICE_HOST = 'pandora-server.local';

@Injectable()
export class NetworkDiscoveryService implements OnApplicationBootstrap, OnApplicationShutdown {
	private readonly logger = new Logger(NetworkDiscoveryService.name);
	private primaryIp = '127.0.0.1';
	private availableIps: string[] = [];
	private mdnsServer: any = null;
	private mdnsActive = false;
	private nodeRole: NodeRole = 'standalone';
	private instituteId: number | null = null;
	private port = Number(process.env.PORT || 3000);

	onApplicationBootstrap() {
		this.detectNetworkIps();
		const envRole = (process.env.NODE_ROLE || process.env.NODE_MODE || 'standalone').toLowerCase();
		if (envRole === 'lan_server' || envRole === 'cloud_server' || envRole === 'standalone') {
			this.nodeRole = envRole;
		}
		if (this.nodeRole === 'lan_server') {
			this.startLanAdvertising();
		}
	}

	onApplicationShutdown() {
		this.stopLanAdvertising();
	}

	public getNodeRole(): NodeRole {
		return this.nodeRole;
	}

	public setInstituteId(instituteId: number | null) {
		this.instituteId = instituteId;
	}

	public setNodeRole(role: NodeRole, port?: number) {
		if (port) this.port = Number(port);
		this.nodeRole = role;
		if (role === 'lan_server') {
			this.startLanAdvertising();
		} else {
			this.stopLanAdvertising();
		}
	}

	public isMdnsActive(): boolean {
		return this.mdnsActive;
	}

	/**
	 * Inicia el anuncio mDNS en la red local como _pandora._tcp.local
	 */
	public startLanAdvertising() {
		this.detectNetworkIps();
		if (this.mdnsServer) {
			this.mdnsActive = true;
			return;
		}

		try {
			const mdns = multicastDns();
			const deviceId = getLocalDeviceId();
			const instanceName = `Pandora-${deviceId.slice(0, 8)}.${SERVICE_TYPE}`;

			mdns.on('query', (query: any) => {
				if (!query || !Array.isArray(query.questions)) return;
				const wantsPandora = query.questions.some(
					(q: any) =>
						q.name === SERVICE_TYPE ||
						q.name === SERVICE_HOST ||
						q.name === instanceName,
				);
				if (!wantsPandora) return;

				this.detectNetworkIps();
				const txtData = [
					`deviceId=${deviceId}`,
					`port=${this.port}`,
					`role=${this.nodeRole}`,
					`instituteId=${this.instituteId ?? ''}`,
				];

				mdns.respond({
					answers: [
						{
							name: SERVICE_TYPE,
							type: 'PTR',
							ttl: 120,
							data: instanceName,
						},
						{
							name: instanceName,
							type: 'SRV',
							ttl: 120,
							data: {
								port: this.port,
								weight: 0,
								priority: 10,
								target: SERVICE_HOST,
							},
						},
						{
							name: instanceName,
							type: 'TXT',
							ttl: 120,
							data: txtData,
						},
						{
							name: SERVICE_HOST,
							type: 'A',
							ttl: 120,
							data: this.primaryIp,
						},
					],
				});
			});

			mdns.on('error', (err: any) => {
				this.logger.warn(`[mDNS] Error en socket mDNS: ${err?.message || err}`);
			});

			this.mdnsServer = mdns;
			this.mdnsActive = true;
			this.logger.log(
				`[mDNS] Anunciando servidor LAN en ${this.primaryIp}:${this.port} (${SERVICE_TYPE})`,
			);
		} catch (err: any) {
			this.mdnsActive = false;
			this.logger.warn(`[mDNS] No se pudo iniciar anuncio mDNS: ${err?.message || err}`);
		}
	}

	public stopLanAdvertising() {
		if (this.mdnsServer) {
			try {
				this.mdnsServer.destroy();
			} catch (_) {}
			this.mdnsServer = null;
		}
		this.mdnsActive = false;
	}

	/**
	 * Descubre servidores Pandora LAN en la red local mediante mDNS.
	 */
	public async discoverLanServers(timeoutMs = 2200): Promise<DiscoveredLanServer[]> {
		return new Promise((resolve) => {
			const found = new Map<string, DiscoveredLanServer>();
			let client: any = null;

			try {
				client = multicastDns();
			} catch (err: any) {
				this.logger.warn(`[mDNS] No se pudo crear cliente mDNS: ${err?.message || err}`);
				return resolve([]);
			}

			let srvPort = 3000;
			const txtInfo: { deviceId?: string; instituteId?: number | null; port?: number } = {};
			let resolvedIp: string | null = null;
			let instanceLabel = 'Servidor Teke LAN';

			const tryRegister = () => {
				if (!resolvedIp) return;
				const port = txtInfo.port || srvPort || 3000;
				const url = `http://${resolvedIp}:${port}`;
				found.set(url, {
					name: instanceLabel,
					ip: resolvedIp,
					port,
					url,
					deviceId: txtInfo.deviceId,
					instituteId: txtInfo.instituteId ?? null,
					discoveredAt: new Date().toISOString(),
				});
			};

			client.on('response', (response: any) => {
				const records = [
					...(response?.answers || []),
					...(response?.additionals || []),
				];
				for (const rec of records) {
					if (rec.type === 'PTR' && rec.name === SERVICE_TYPE && typeof rec.data === 'string') {
						instanceLabel = rec.data.replace(`.${SERVICE_TYPE}`, '');
					} else if (rec.type === 'SRV' && rec.data) {
						srvPort = Number(rec.data.port) || 3000;
					} else if (rec.type === 'A' && typeof rec.data === 'string') {
						if (rec.name === SERVICE_HOST || String(rec.name).includes('pandora')) {
							resolvedIp = rec.data;
						}
					} else if (rec.type === 'TXT' && Array.isArray(rec.data)) {
						for (const buf of rec.data) {
							const line = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf);
							const [k, v] = line.split('=');
							if (k === 'deviceId' && v) txtInfo.deviceId = v;
							if (k === 'port' && v) txtInfo.port = Number(v);
							if (k === 'instituteId' && v) txtInfo.instituteId = Number(v);
						}
					}
				}
				tryRegister();
			});

			client.on('error', () => {});

			try {
				client.query({
					questions: [
						{ name: SERVICE_TYPE, type: 'PTR' },
						{ name: SERVICE_HOST, type: 'A' },
					],
				});
			} catch (_) {}

			setTimeout(() => {
				try {
					client.destroy();
				} catch (_) {}
				resolve(Array.from(found.values()));
			}, timeoutMs);
		});
	}

	/**
	 * Detecta todas las direcciones IP IPv4 disponibles en las interfaces de red.
	 */
	public detectNetworkIps(): { primaryIp: string; allIps: string[] } {
		const interfaces = os.networkInterfaces();
		const detectedIps: { ip: string; iface: string; priority: number }[] = [];

		for (const ifaceName in interfaces) {
			const ifaceList = interfaces[ifaceName];
			if (!ifaceList) continue;

			for (const iface of ifaceList) {
				const isIpv4 =
					iface.family === 'IPv4' ||
					(iface.family as any) === 4 ||
					(iface.family as any) === '4';

				if (isIpv4 && !iface.internal && iface.address !== '127.0.0.1') {
					const nameLower = ifaceName.toLowerCase();
					let priority = 10;

					if (nameLower.startsWith('wlan') || nameLower.includes('wi-fi') || nameLower.includes('wireless')) {
						priority = 100;
					} else if (nameLower.startsWith('ap') || nameLower.startsWith('rndis') || nameLower.includes('hotspot')) {
						priority = 90;
					} else if (nameLower.startsWith('eth') || nameLower.startsWith('en') || nameLower.includes('ethernet')) {
						priority = 50;
					}

					detectedIps.push({ ip: iface.address, iface: ifaceName, priority });
				}
			}
		}

		detectedIps.sort((a, b) => b.priority - a.priority);

		this.availableIps = detectedIps.map((d) => d.ip);
		this.primaryIp = this.availableIps.length > 0 ? this.availableIps[0] : '127.0.0.1';

		return { primaryIp: this.primaryIp, allIps: this.availableIps };
	}

	/**
	 * Obtiene información de red actual para la UI del frontend
	 */
	public getServerNetworkInfo(port: number | string = this.port) {
		this.detectNetworkIps();
		const effectivePort = Number(port) || this.port || 3000;
		const primaryUrl = `http://${this.primaryIp}:${effectivePort}`;

		return {
			ip: this.primaryIp,
			allIps: this.availableIps,
			port: effectivePort,
			primaryUrl,
			urls: this.availableIps.map((ip) => `http://${ip}:${effectivePort}`),
			nodeRole: this.nodeRole,
			mdnsActive: this.mdnsActive,
			deviceId: getLocalDeviceId(),
		};
	}
}
