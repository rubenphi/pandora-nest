import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable } from '@nestjs/common';
import { UsersService } from 'src/modules/users/users.service';
import { Payload } from 'src/common/interfaces/payload.interface';
import { ConfigService } from '@nestjs/config'; // Import ConfigService
import { Role } from '../roles.decorator';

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

	async validate(payload: Payload) {
		const { sub: id, instituteId } = payload;
		const user = await this.userService.getUser(id);
		if (
			user &&
			user.rol === Role.SuperAdmin &&
			instituteId &&
			Number(instituteId) > 0
		) {
			user.institute = {
				...(user.institute || {}),
				id: Number(instituteId),
			} as any;
		}
		return user;
	}
}
