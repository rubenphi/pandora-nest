import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable } from '@nestjs/common';
import { UsersService } from 'src/modules/users/users.service';
import { Payload } from 'src/common/interfaces/payload.interface';
import { ConfigService } from '@nestjs/config'; // Import ConfigService
import { Role } from '../roles.decorator';
import {
	userAuthCache,
	invalidateUserCache as invalidateCachedUser,
} from 'src/common/cache/request-cache.util';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
	constructor(
		private userService: UsersService,
		private configService: ConfigService, // Inject ConfigService
	) {
		super({
			jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
			ignoreExpiration: false,
			secretOrKey: configService.get<string>('HASH_KEY') || process.env.HASH_KEY || 'pandora-key-hash',
		});
	}

	static invalidateUserCache(userId: number): void {
		invalidateCachedUser(userId);
	}

	async validate(payload: Payload) {
		const { sub: id, instituteId } = payload;
		let user = userAuthCache.get(id);
		if (!user) {
			user = await this.userService.getUser(id);
			if (user) {
				userAuthCache.set(id, user);
			}
		}
		if (
			user &&
			user.rol === Role.SuperAdmin &&
			instituteId &&
			Number(instituteId) > 0
		) {
			return {
				...user,
				institute: {
					...(user.institute || {}),
					id: Number(instituteId),
				} as any,
			};
		}
		return user;
	}
}
