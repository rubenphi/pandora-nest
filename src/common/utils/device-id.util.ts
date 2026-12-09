import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { v4 as uuidv4 } from 'uuid';
import { getPersistentBaseDir } from './paths.util';

let cachedDeviceId: string | null = null;

/**
 * Obtiene (o genera y persiste) un identificador único de dispositivo para este nodo Pandora.
 */
export function getLocalDeviceId(): string {
	if (cachedDeviceId) {
		return cachedDeviceId;
	}

	if (process.env.DEVICE_ID && process.env.DEVICE_ID.trim().length > 0) {
		cachedDeviceId = process.env.DEVICE_ID.trim();
		return cachedDeviceId;
	}

	try {
		const storageDir = join(getPersistentBaseDir(), 'pandora_storage');
		if (!existsSync(storageDir)) {
			mkdirSync(storageDir, { recursive: true });
		}
		const deviceFile = join(storageDir, 'device.json');
		if (existsSync(deviceFile)) {
			const raw = readFileSync(deviceFile, 'utf8');
			const parsed = JSON.parse(raw);
			if (parsed && typeof parsed.deviceId === 'string' && parsed.deviceId.trim()) {
				cachedDeviceId = parsed.deviceId.trim();
				return cachedDeviceId;
			}
		}

		const newId = uuidv4();
		writeFileSync(
			deviceFile,
			JSON.stringify({ deviceId: newId, createdAt: new Date().toISOString() }, null, 2),
			'utf8',
		);
		cachedDeviceId = newId;
		return cachedDeviceId;
	} catch (_) {
		cachedDeviceId = uuidv4();
		return cachedDeviceId;
	}
}
