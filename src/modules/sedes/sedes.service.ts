import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { isGlobalAdmin } from '../../common/utils/tenant.util';
import { Role } from '../auth/roles.decorator';
import { Institute } from '../institutes/institute.entity';
import { User } from '../users/user.entity';
import { CreateSedeDto, UpdateSedeDto, QuerySedeDto } from './dto';
import { Sede } from './sede.entity';

@Injectable()
export class SedesService {
	constructor(
		@InjectRepository(Sede)
		private readonly sedeRepository: Repository<Sede>,
		@InjectRepository(Institute)
		private readonly instituteRepository: Repository<Institute>,
	) {}

	private assertCanManageInstitute(user: User, instituteId: number): void {
		if (!isGlobalAdmin(user) && Number(user.institute?.id) !== Number(instituteId)) {
			throw new ForbiddenException(
				'You are not allowed to manage sedes of this institute',
			);
		}
	}

	private async findInstitute(id: number): Promise<Institute> {
		return await this.instituteRepository
			.findOneOrFail({ where: { id } })
			.catch(() => {
				throw new NotFoundException('Institute not found');
			});
	}

	async getSedes(querySede: QuerySedeDto, user: User): Promise<Sede[]> {
		const instituteId =
			isGlobalAdmin(user) ? querySede?.instituteId : user.institute?.id;
		const where: any = {};
		if (instituteId !== undefined && instituteId !== null) {
			where.institute = { id: instituteId };
		}
		if (querySede?.name) where.name = querySede.name;
		if (querySede?.daneCode) where.daneCode = querySede.daneCode;
		if (querySede?.exist !== undefined) where.exist = querySede.exist;

		return await this.sedeRepository.find({
			where,
			relations: ['institute'],
		});
	}

	async getSede(id: number, user: User): Promise<Sede> {
		const sede: Sede = await this.sedeRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute', 'courses'],
			})
			.catch(() => {
				throw new NotFoundException('Sede not found');
			});

		this.assertCanManageInstitute(user, sede.institute.id);
		return sede;
	}

	async createSede(sedeDto: CreateSedeDto, user: User): Promise<Sede> {
		this.assertCanManageInstitute(user, sedeDto.instituteId);
		const institute = await this.findInstitute(sedeDto.instituteId);

		const name = sedeDto.name?.trim();
		if (!name) {
			throw new BadRequestException('Sede name cannot be empty');
		}

		const sede = this.sedeRepository.create({
			name,
			daneCode: sedeDto.daneCode?.trim(),
			institute,
			exist: sedeDto.exist,
		});
		return await this.sedeRepository.save(sede);
	}

	async updateSede(
		id: number,
		sedeDto: UpdateSedeDto,
		user: User,
	): Promise<Sede> {
		const sede: Sede = await this.sedeRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException('Sede not found');
			});

		this.assertCanManageInstitute(user, sede.institute.id);

		if (sedeDto.instituteId !== undefined) {
			if (sedeDto.instituteId !== sede.institute.id) {
				this.assertCanManageInstitute(user, sedeDto.instituteId);
			}
			sede.institute = await this.findInstitute(sedeDto.instituteId);
		}
		if (sedeDto.name !== undefined) {
			const name = sedeDto.name.trim();
			if (!name) {
				throw new BadRequestException('Sede name cannot be empty');
			}
			sede.name = name;
		}
		if (sedeDto.daneCode !== undefined) {
			sede.daneCode = sedeDto.daneCode.trim();
		}
		if (sedeDto.exist !== undefined) {
			sede.exist = sedeDto.exist;
		}

		return await this.sedeRepository.save(sede);
	}

	async deleteSede(id: number, user: User): Promise<void> {
		const sede: Sede = await this.sedeRepository
			.findOneOrFail({
				where: { id },
				relations: ['institute'],
			})
			.catch(() => {
				throw new NotFoundException('Sede not found');
			});

		this.assertCanManageInstitute(user, sede.institute.id);
		sede.exist = false;
		await this.sedeRepository.save(sede);
	}
}
