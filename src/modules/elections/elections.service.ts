import {
	BadRequestException,
	ConflictException,
	ForbiddenException,
	Injectable,
	NotFoundException,
	OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { Role } from '../auth/roles.decorator';
import { Area } from '../areas/area.entity';
import { Course } from '../courses/course.entity';
import { EducationGradeLevel } from '../education-levels/education-grade-level.entity';
import { Institute } from '../institutes/institute.entity';
import { Sede } from '../sedes/sede.entity';
import { User } from '../users/user.entity';
import { EnrollmentStatus, UserToCourse } from '../users/userToCourse.entity';
import {
	AddCandidateDto,
	AssignGovernanceRoleDto,
	CastVirtualVoteDto,
	CreateElectionDto,
	ImportOmrBatchDto,
	QueryElectionsDto,
	UpdateCandidateDto,
	UpdateElectionDto,
	UpdateElectionScheduleDto,
} from './dto';
import { ElectionBallot } from './entities/election-ballot.entity';
import { ElectionCandidate } from './entities/election-candidate.entity';
import {
	Election,
	ElectionScope,
	ElectionStatus,
	MultiSalonVoceroPhase,
} from './entities/election.entity';
import {
	ElectionVoterRegistry,
	VoteChannel,
} from './entities/election-voter-registry.entity';
import {
	GovernanceAssignmentMethod,
	GovernanceRoleCatalog,
	GovernanceRoleCategory,
	GovernanceRoleScope,
} from './entities/governance-role-catalog.entity';
import { StudentGovernanceRole } from './entities/student-governance-role.entity';

const DEFAULT_ROLE_CATALOG: Array<Partial<GovernanceRoleCatalog>> = [
	{
		code: 'PERSONERO',
		name: 'Personero/a estudiantil',
		category: GovernanceRoleCategory.GOBIERNO_ESCOLAR,
		scope: GovernanceRoleScope.INSTITUTE,
		maxSlots: 1,
		assignmentMethod: GovernanceAssignmentMethod.VOTE,
	},
	{
		code: 'CONTRALOR',
		name: 'Contralor/a estudiantil',
		category: GovernanceRoleCategory.GOBIERNO_ESCOLAR,
		scope: GovernanceRoleScope.INSTITUTE,
		maxSlots: 1,
		assignmentMethod: GovernanceAssignmentMethod.VOTE,
	},
	{
		code: 'CONSEJO_DIRECTIVO',
		name: 'Representante al Consejo Directivo',
		category: GovernanceRoleCategory.GOBIERNO_ESCOLAR,
		scope: GovernanceRoleScope.COUNCIL,
		maxSlots: 1,
		assignmentMethod: GovernanceAssignmentMethod.VOTE,
		requiresGradeCode: '11',
		requiresCouncilMember: true,
	},
	{
		code: 'VOCERO_GRADO',
		name: 'Vocero o representante de grado',
		category: GovernanceRoleCategory.GOBIERNO_ESCOLAR,
		scope: GovernanceRoleScope.GRADE_LEVEL,
		maxSlots: 1,
		assignmentMethod: GovernanceAssignmentMethod.VOTE,
	},
	{
		code: 'VOCERO_CURSO',
		name: 'Vocero o representante de curso',
		category: GovernanceRoleCategory.GOBIERNO_ESCOLAR,
		scope: GovernanceRoleScope.COURSE,
		maxSlots: 1,
		assignmentMethod: GovernanceAssignmentMethod.VOTE,
	},
	{
		code: 'PRESIDENTE_CONSEJO',
		name: 'Presidente/a del Consejo Estudiantil',
		category: GovernanceRoleCategory.MESA_DIRECTIVA,
		scope: GovernanceRoleScope.COUNCIL,
		maxSlots: 1,
		assignmentMethod: GovernanceAssignmentMethod.VOTE,
		requiresCouncilMember: true,
	},
	{
		code: 'VICEPRESIDENTE',
		name: 'Vicepresidente/a',
		category: GovernanceRoleCategory.MESA_DIRECTIVA,
		scope: GovernanceRoleScope.COURSE,
		maxSlots: 1,
		assignmentMethod: GovernanceAssignmentMethod.VOTE,
	},
	{
		code: 'SECRETARIO',
		name: 'Secretario/a',
		category: GovernanceRoleCategory.MESA_DIRECTIVA,
		scope: GovernanceRoleScope.COURSE,
		maxSlots: 1,
		assignmentMethod: GovernanceAssignmentMethod.VOTE,
	},
	{
		code: 'TESORERO',
		name: 'Tesorero/a',
		category: GovernanceRoleCategory.MESA_DIRECTIVA,
		scope: GovernanceRoleScope.COURSE,
		maxSlots: 1,
		assignmentMethod: GovernanceAssignmentMethod.VOTE,
	},
	{
		code: 'MONITOR_CONVIVENCIA',
		name: 'Monitor de convivencia',
		category: GovernanceRoleCategory.MONITORIA,
		scope: GovernanceRoleScope.COURSE,
		maxSlots: 1,
		assignmentMethod: GovernanceAssignmentMethod.BOTH,
	},
	{
		code: 'MONITOR_ACADEMICO',
		name: 'Monitor académico',
		category: GovernanceRoleCategory.MONITORIA,
		scope: GovernanceRoleScope.AREA,
		maxSlots: 1,
		assignmentMethod: GovernanceAssignmentMethod.BOTH,
	},
	{
		code: 'MONITOR_ASISTENCIA',
		name: 'Monitor de asistencia',
		category: GovernanceRoleCategory.MONITORIA,
		scope: GovernanceRoleScope.COURSE,
		maxSlots: 1,
		assignmentMethod: GovernanceAssignmentMethod.BOTH,
	},
	{
		code: 'MONITOR_AMBIENTAL',
		name: 'Monitor ambiental',
		category: GovernanceRoleCategory.MONITORIA,
		scope: GovernanceRoleScope.COURSE,
		maxSlots: 2,
		assignmentMethod: GovernanceAssignmentMethod.BOTH,
	},
	{
		code: 'MONITOR_DEPORTIVO_CULTURAL',
		name: 'Monitor deportivo y cultural',
		category: GovernanceRoleCategory.MONITORIA,
		scope: GovernanceRoleScope.COURSE,
		maxSlots: 2,
		assignmentMethod: GovernanceAssignmentMethod.BOTH,
	},
];

@Injectable()
export class ElectionsService implements OnModuleInit {
	constructor(
		private readonly dataSource: DataSource,
		@InjectRepository(GovernanceRoleCatalog)
		private readonly catalogRepo: Repository<GovernanceRoleCatalog>,
		@InjectRepository(Election)
		private readonly electionRepo: Repository<Election>,
		@InjectRepository(ElectionCandidate)
		private readonly candidateRepo: Repository<ElectionCandidate>,
		@InjectRepository(ElectionVoterRegistry)
		private readonly voterRegistryRepo: Repository<ElectionVoterRegistry>,
		@InjectRepository(ElectionBallot)
		private readonly ballotRepo: Repository<ElectionBallot>,
		@InjectRepository(StudentGovernanceRole)
		private readonly governanceRoleRepo: Repository<StudentGovernanceRole>,
		@InjectRepository(UserToCourse)
		private readonly userToCourseRepo: Repository<UserToCourse>,
		@InjectRepository(User)
		private readonly userRepo: Repository<User>,
		@InjectRepository(Course)
		private readonly courseRepo: Repository<Course>,
	) {}

	async onModuleInit() {
		await this.ensureDefaultCatalog();
	}

	async ensureDefaultCatalog() {
		for (const item of DEFAULT_ROLE_CATALOG) {
			const exists = await this.catalogRepo.findOne({
				where: { code: item.code },
			});
			if (!exists) {
				await this.catalogRepo.save(this.catalogRepo.create(item));
			}
		}
	}

	async getCatalog() {
		return this.catalogRepo.find({
			where: { active: true },
			order: { id: 'ASC' },
		});
	}

	async searchEligibleStudents(params: {
		instituteId?: number;
		year?: number;
		sedeId?: number;
		educationGradeLevelId?: number;
		courseId?: number;
	}) {
		const qb = this.userToCourseRepo
			.createQueryBuilder('utc')
			.innerJoinAndSelect('utc.user', 'user')
			.innerJoinAndSelect('utc.course', 'course')
			.leftJoinAndSelect('course.sede', 'sede')
			.leftJoinAndSelect('course.educationGradeLevel', 'gradeLevel')
			.leftJoin('course.institute', 'institute')
			.where('utc.active = :active', { active: true })
			.andWhere('utc.enrollmentStatus = :status', {
				status: EnrollmentStatus.MATRICULADO,
			})
			.andWhere('user.rol IN (:...roles)', {
				roles: [Role.Student, Role.User],
			});

		if (params.instituteId) {
			qb.andWhere('institute.id = :instituteId', {
				instituteId: params.instituteId,
			});
		}
		if (params.year) {
			qb.andWhere('utc.year = :year', { year: params.year });
		}
		if (params.sedeId) {
			qb.andWhere('sede.id = :sedeId', { sedeId: params.sedeId });
		}
		if (params.educationGradeLevelId) {
			qb.andWhere('gradeLevel.id = :gradeLevelId', {
				gradeLevelId: params.educationGradeLevelId,
			});
		}
		if (params.courseId) {
			qb.andWhere('course.id = :courseId', { courseId: params.courseId });
		}

		const rows = await qb.orderBy('user.name', 'ASC').getMany();
		const byUser = new Map<number, any>();
		for (const r of rows) {
			if (!r.user || byUser.has(r.user.id)) continue;
			byUser.set(r.user.id, {
				id: r.user.id,
				name: r.user.name,
				lastName: r.user.lastName,
				code: r.user.code,
				document: r.user.document,
				courseId: r.course?.id || null,
				courseName: r.course?.name || null,
				sedeId: r.course?.sede?.id || null,
				sedeName: r.course?.sede?.name || null,
				gradeLevelId: r.course?.educationGradeLevel?.id || null,
				gradeLevelName: r.course?.educationGradeLevel?.name || null,
			});
		}
		return Array.from(byUser.values());
	}

	async getAvailableYears(instituteId?: number): Promise<number[]> {
		const elQb = this.electionRepo
			.createQueryBuilder('e')
			.select('DISTINCT e.year', 'year');
		if (instituteId) {
			elQb.where('e.instituteId = :instituteId', { instituteId });
		}
		const roleQb = this.governanceRoleRepo
			.createQueryBuilder('r')
			.select('DISTINCT r.year', 'year');
		if (instituteId) {
			roleQb.where('r.instituteId = :instituteId', { instituteId });
		}

		const [elRows, roleRows] = await Promise.all([
			elQb.getRawMany(),
			roleQb.getRawMany(),
		]);

		const currentYear = new Date().getFullYear();
		const yearSet = new Set<number>([currentYear, currentYear + 1]);
		for (const r of [...elRows, ...roleRows]) {
			if (r?.year) yearSet.add(Number(r.year));
		}
		return Array.from(yearSet).sort((a, b) => b - a);
	}

	private isGlobalDirective(user: User): boolean {
		return [Role.SuperAdmin, Role.Admin, Role.Director, Role.Coordinator].includes(
			user.rol as Role,
		);
	}

	private async assertCanManageCourse(user: User, courseId: number) {
		if (this.isGlobalDirective(user)) return;
		const assignment = await this.userToCourseRepo.findOne({
			where: {
				user: { id: user.id },
				course: { id: courseId },
				active: true,
			},
		});
		if (
			!assignment ||
			![Role.DirectorCurso, Role.Teacher].includes(assignment.rol as Role)
		) {
			throw new ForbiddenException(
				'No tienes permisos de director de curso sobre este salón.',
			);
		}
	}

	async createElection(dto: CreateElectionDto, user: User) {
		const isDirective = this.isGlobalDirective(user);
		if (!isDirective) {
			if (
				![ElectionScope.COURSE, ElectionScope.CUSTOM_COURSE].includes(
					dto.scope,
				) ||
				!dto.courseId
			) {
				throw new ForbiddenException(
					'Un docente/director de curso solo puede crear elecciones para su propio curso.',
				);
			}
			await this.assertCanManageCourse(user, dto.courseId);
		}

		const isOfficial = dto.isOfficialRole ?? true;
		let roleCatalog: GovernanceRoleCatalog | null = null;
		if (isOfficial) {
			if (!dto.roleCatalogId) {
				throw new BadRequestException(
					'Debe seleccionar un cargo del catálogo oficial.',
				);
			}
			roleCatalog = await this.catalogRepo.findOne({
				where: { id: dto.roleCatalogId, active: true },
			});
			if (!roleCatalog) {
				throw new NotFoundException('Cargo oficial no encontrado.');
			}
		}

		const election = this.electionRepo.create({
			title: dto.title.trim(),
			description: dto.description?.trim() || null,
			year: dto.year,
			scope: dto.scope,
			status: ElectionStatus.DRAFT,
			isOfficialRole: isOfficial,
			roleCatalog,
			institute: { id: dto.instituteId } as Institute,
			sede: dto.sedeId ? ({ id: dto.sedeId } as Sede) : null,
			educationGradeLevel: dto.educationGradeLevelId
				? ({ id: dto.educationGradeLevelId } as EducationGradeLevel)
				: null,
			course: dto.courseId ? ({ id: dto.courseId } as Course) : null,
			area: dto.areaId ? ({ id: dto.areaId } as Area) : null,
			createdBy: { id: user.id } as User,
			allowBlankVote: dto.allowBlankVote ?? true,
			quorumPercent: dto.quorumPercent ?? 0,
			multiSalonVoceroPhase:
				dto.multiSalonVoceroPhase ?? MultiSalonVoceroPhase.NONE,
			opensAt: dto.opensAt ? new Date(dto.opensAt) : null,
			closesAt: dto.closesAt ? new Date(dto.closesAt) : null,
		});

		return this.electionRepo.save(election);
	}

	async findAll(query: QueryElectionsDto) {
		const qb = this.electionRepo
			.createQueryBuilder('e')
			.leftJoinAndSelect('e.roleCatalog', 'roleCatalog')
			.leftJoinAndSelect('e.createdBy', 'createdBy')
			.leftJoinAndSelect('e.course', 'course')
			.leftJoinAndSelect('e.educationGradeLevel', 'gradeLevel')
			.leftJoinAndSelect('e.sede', 'sede')
			.leftJoinAndSelect('e.candidates', 'candidates')
			.leftJoinAndSelect('candidates.student', 'student')
			.orderBy('e.createdAt', 'DESC');

		if (query.instituteId) {
			qb.andWhere('e.instituteId = :instituteId', {
				instituteId: query.instituteId,
			});
		}
		if (query.year) {
			qb.andWhere('e.year = :year', { year: query.year });
		}
		if (query.courseId) {
			qb.andWhere('e.courseId = :courseId', { courseId: query.courseId });
		}

		return qb.getMany();
	}

	async findOne(id: number) {
		const election = await this.electionRepo.findOne({
			where: { id },
			relations: [
				'roleCatalog',
				'institute',
				'sede',
				'educationGradeLevel',
				'course',
				'area',
				'createdBy',
				'candidates',
				'candidates.student',
			],
		});
		if (!election) {
			throw new NotFoundException('Elección no encontrada.');
		}
		return election;
	}

	async addCandidate(electionId: number, dto: AddCandidateDto, user: User) {
		const election = await this.findOne(electionId);
		if (election.status === ElectionStatus.CLOSED) {
			throw new BadRequestException(
				'No se pueden postular candidatos en una elección cerrada.',
			);
		}
		if (!this.isGlobalDirective(user)) {
			if (!election.course) {
				throw new ForbiddenException(
					'No tienes permisos para editar esta elección.',
				);
			}
			await this.assertCanManageCourse(user, election.course.id);
		}

		let student: User | null = null;
		let displayName = dto.displayName?.trim() || null;

		if (dto.studentId && !dto.isBlankVote) {
			student = await this.userRepo.findOne({ where: { id: dto.studentId } });
			if (!student) {
				throw new NotFoundException('Estudiante candidato no encontrado.');
			}
			displayName =
				displayName || `${student.name} ${student.lastName || ''}`.trim();

			if (election.isOfficialRole && election.roleCatalog) {
				await this.validateCandidateEligibility(election, student);
			}
		}

		if (!student && !displayName && !dto.isBlankVote) {
			throw new BadRequestException(
				'Debe indicar un estudiante o un nombre visible para la opción.',
			);
		}

		const nextNumber =
			dto.ballotNumber ?? (election.candidates?.length || 0) + 1;

		const candidate = this.candidateRepo.create({
			election,
			student,
			displayName: dto.isBlankVote ? 'Voto en blanco' : displayName,
			ballotNumber: nextNumber,
			slogan: dto.slogan?.trim() || null,
			proposal: dto.proposal?.trim() || null,
			photoUrl: dto.photoUrl || null,
			partyColor: dto.partyColor || null,
			partySymbol: dto.partySymbol || null,
			isBlankVote: dto.isBlankVote ?? false,
		});

		return this.candidateRepo.save(candidate);
	}

	async updateCandidate(
		electionId: number,
		candidateId: number,
		dto: UpdateCandidateDto,
		user: User,
	) {
		const election = await this.findOne(electionId);
		if (election.status === ElectionStatus.CLOSED) {
			throw new BadRequestException(
				'No se pueden editar candidaturas de una elección cerrada.',
			);
		}
		if (!this.isGlobalDirective(user)) {
			if (!election.course) {
				throw new ForbiddenException(
					'No tienes permisos para editar esta candidatura.',
				);
			}
			await this.assertCanManageCourse(user, election.course.id);
		}

		const candidate = await this.candidateRepo.findOne({
			where: { id: candidateId, election: { id: electionId } },
		});
		if (!candidate) {
			throw new NotFoundException('Candidato no encontrado en esta elección.');
		}

		if (dto.displayName !== undefined) {
			candidate.displayName = dto.displayName.trim();
		}
		if (dto.ballotNumber !== undefined) {
			candidate.ballotNumber = dto.ballotNumber;
		}
		if (dto.slogan !== undefined) {
			candidate.slogan = dto.slogan.trim() || null;
		}
		if (dto.proposal !== undefined) {
			candidate.proposal = dto.proposal.trim() || null;
		}
		if (dto.photoUrl !== undefined) {
			candidate.photoUrl = dto.photoUrl || null;
		}
		if (dto.partyColor !== undefined) {
			candidate.partyColor = dto.partyColor || null;
		}
		if (dto.partySymbol !== undefined) {
			candidate.partySymbol = dto.partySymbol || null;
		}

		return this.candidateRepo.save(candidate);
	}

	async removeCandidate(electionId: number, candidateId: number, user: User) {
		const election = await this.findOne(electionId);
		if (election.status === ElectionStatus.CLOSED) {
			throw new BadRequestException(
				'No se pueden eliminar candidaturas de una elección cerrada.',
			);
		}
		if (!this.isGlobalDirective(user)) {
			if (!election.course) {
				throw new ForbiddenException(
					'No tienes permisos para eliminar esta candidatura.',
				);
			}
			await this.assertCanManageCourse(user, election.course.id);
		}
		const candidate = await this.candidateRepo.findOne({
			where: { id: candidateId, election: { id: electionId } },
		});
		if (!candidate) {
			throw new NotFoundException('Candidato no encontrado.');
		}
		const ballotCount = await this.ballotRepo.count({
			where: { candidate: { id: candidateId } },
		});
		if (ballotCount > 0) {
			throw new BadRequestException(
				'No se puede eliminar una candidatura que ya tiene votos registrados.',
			);
		}
		await this.candidateRepo.delete(candidateId);
		return { deleted: true };
	}

	private async validateCandidateEligibility(
		election: Election,
		student: User,
	) {
		const enrollment = await this.userToCourseRepo.findOne({
			where: {
				user: { id: student.id },
				year: election.year,
				active: true,
				enrollmentStatus: EnrollmentStatus.MATRICULADO,
			},
			relations: ['course', 'course.educationGradeLevel', 'course.institute'],
		});

		if (
			!enrollment ||
			enrollment.course?.institute?.id !== election.institute.id
		) {
			throw new BadRequestException(
				'El candidato debe estar matriculado activamente en la institución para el año lectivo.',
			);
		}

		if (election.roleCatalog?.requiresGradeCode) {
			const expected = election.roleCatalog.requiresGradeCode;
			const actual = enrollment.course?.educationGradeLevel?.code;
			const matches =
				actual === expected ||
				(expected === '11' && actual === 'G11') ||
				(expected === 'G11' && actual === '11');
			if (!matches) {
				throw new BadRequestException(
					`Este cargo requiere que el candidato pertenezca al grado ${expected}.`,
				);
			}
		}

		if (election.roleCatalog?.requiresCouncilMember) {
			const councilRole = await this.governanceRoleRepo.findOne({
				where: [
					{
						user: { id: student.id },
						institute: { id: election.institute.id },
						year: election.year,
						active: true,
						roleCatalog: { code: 'VOCERO_GRADO' },
					},
					{
						user: { id: student.id },
						institute: { id: election.institute.id },
						year: election.year,
						active: true,
						roleCatalog: { code: 'VOCERO_CURSO' },
					},
				],
				relations: ['roleCatalog'],
			});
			if (!councilRole) {
				throw new BadRequestException(
					'Este cargo requiere que el candidato sea vocero integrante del Consejo Estudiantil.',
				);
			}
		}
	}

	async openElection(electionId: number, user: User) {
		const election = await this.findOne(electionId);
		if (!this.isGlobalDirective(user)) {
			if (!election.course) {
				throw new ForbiddenException('Sin permisos para abrir esta elección.');
			}
			await this.assertCanManageCourse(user, election.course.id);
		}
		if (election.status !== ElectionStatus.DRAFT) {
			throw new BadRequestException('La elección ya fue abierta o cerrada.');
		}
		const activeCandidates = (election.candidates || []).filter(
			(c) => c.active && !c.isBlankVote,
		);
		if (activeCandidates.length === 0) {
			throw new BadRequestException(
				'Debe registrar al menos un candidato antes de abrir la elección.',
			);
		}
		election.status = ElectionStatus.OPEN;
		if (!election.opensAt) {
			election.opensAt = new Date();
		}
		return this.electionRepo.save(election);
	}

	async updateElection(
		electionId: number,
		dto: UpdateElectionDto,
		user: User,
	) {
		const election = await this.findOne(electionId);
		if (!this.isGlobalDirective(user)) {
			const targetCourseId = dto.courseId ?? election.course?.id;
			if (!targetCourseId || election.createdBy?.id !== user.id) {
				throw new ForbiddenException(
					'No tienes permisos para editar esta elección.',
				);
			}
			await this.assertCanManageCourse(user, targetCourseId);
		}
		if (election.status === ElectionStatus.CLOSED) {
			throw new BadRequestException(
				'Reabre la elección antes de editarla.',
			);
		}

		if (dto.title !== undefined) election.title = dto.title.trim();
		if (dto.description !== undefined) {
			election.description = dto.description?.trim() || null;
		}
		if (dto.year !== undefined) election.year = dto.year;
		if (dto.scope !== undefined) {
			if (
				!this.isGlobalDirective(user) &&
				![ElectionScope.COURSE, ElectionScope.CUSTOM_COURSE].includes(dto.scope)
			) {
				throw new ForbiddenException(
					'Solo directivos o administradores pueden asignar elecciones institucionales, de sede, grado o consejo.',
				);
			}
			election.scope = dto.scope;
		}
		if (dto.sedeId !== undefined) {
			election.sede = dto.sedeId ? ({ id: dto.sedeId } as Sede) : null;
		}
		if (dto.educationGradeLevelId !== undefined) {
			election.educationGradeLevel = dto.educationGradeLevelId
				? ({ id: dto.educationGradeLevelId } as EducationGradeLevel)
				: null;
		}
		if (dto.courseId !== undefined) {
			election.course = dto.courseId ? ({ id: dto.courseId } as Course) : null;
		}
		if (dto.isOfficialRole !== undefined) {
			election.isOfficialRole = dto.isOfficialRole;
		}
		if (dto.roleCatalogId !== undefined) {
			election.roleCatalog = dto.roleCatalogId
				? ({ id: dto.roleCatalogId } as GovernanceRoleCatalog)
				: null;
		}
		if (dto.allowBlankVote !== undefined) {
			election.allowBlankVote = dto.allowBlankVote;
		}
		if (dto.closesAt !== undefined) {
			election.closesAt = dto.closesAt ? new Date(dto.closesAt) : null;
		}

		return this.electionRepo.save(election);
	}

	async reopenElection(electionId: number, user: User) {
		const election = await this.findOne(electionId);
		if (!this.isGlobalDirective(user)) {
			if (election.createdBy?.id !== user.id) {
				throw new ForbiddenException(
					'Solo quien creó la elección o un directivo puede reabrirla.',
				);
			}
			if (election.course) {
				await this.assertCanManageCourse(user, election.course.id);
			}
		}
		if (election.status !== ElectionStatus.CLOSED) {
			throw new BadRequestException('La elección no está cerrada.');
		}

		// Desactivar rol asignado automáticamente al cerrar esta elección para evitar duplicados al volver a cerrarla
		await this.governanceRoleRepo.update(
			{ sourceElection: { id: election.id }, active: true },
			{ active: false },
		);

		election.status = ElectionStatus.OPEN;
		if (election.closesAt && new Date() > election.closesAt) {
			election.closesAt = null;
		}
		return this.electionRepo.save(election);
	}

	private async checkVoterEligibility(
		election: Election,
		user: User,
	): Promise<{ eligible: boolean; reason?: string }> {
		const rawEnrollments = await this.userToCourseRepo.find({
			where: {
				user: { id: user.id },
				year: election.year,
				active: true,
			},
			relations: [
				'course',
				'course.institute',
				'course.sede',
				'course.sede.institute',
				'course.educationGradeLevel',
			],
		});

		let userInstituteId = user.institute?.id;
		if (!userInstituteId) {
			const dbUser = await this.userRepo.findOne({
				where: { id: user.id },
				relations: ['institute'],
			});
			userInstituteId = dbUser?.institute?.id;
		}

		const enrollments = Array.isArray(rawEnrollments) ? rawEnrollments : [];
		const instituteEnrollments = enrollments.filter((e) => {
			const enrollmentInstId =
				e.course?.institute?.id ??
				e.course?.sede?.institute?.id ??
				userInstituteId;
			return enrollmentInstId === election.institute.id;
		});

		const belongsToInstitute =
			instituteEnrollments.length > 0 ||
			userInstituteId === election.institute.id;

		if (!belongsToInstitute) {
			console.log(
				`[Elections] checkVoterEligibility failed institute: user=${user.id}, userInst=${userInstituteId}, electionInst=${election.institute.id}, year=${election.year}, rawEnrollments=${enrollments.length}`,
			);
			return {
				eligible: false,
				reason: 'No estás habilitado para votar en esta institución.',
			};
		}

		if (
			election.scope === ElectionScope.SEDE &&
			election.sede &&
			!instituteEnrollments.some(
				(e) => e.course?.sede?.id === election.sede.id,
			)
		) {
			return {
				eligible: false,
				reason: 'Esta elección corresponde a otra sede/jornada.',
			};
		}

		if (
			election.scope === ElectionScope.GRADE_LEVEL &&
			election.educationGradeLevel &&
			!instituteEnrollments.some(
				(e) =>
					e.course?.educationGradeLevel?.id ===
					election.educationGradeLevel.id,
			)
		) {
			return {
				eligible: false,
				reason: 'Esta elección corresponde a otro grado.',
			};
		}

		if (
			[ElectionScope.COURSE, ElectionScope.CUSTOM_COURSE].includes(
				election.scope,
			) &&
			election.course &&
			!instituteEnrollments.some(
				(e) => e.course?.id === election.course.id,
			)
		) {
			return {
				eligible: false,
				reason: 'Esta elección es exclusiva de otro curso.',
			};
		}

		if (
			election.scope === ElectionScope.COUNCIL ||
			election.multiSalonVoceroPhase === MultiSalonVoceroPhase.GRADE_VOCERO
		) {
			const isVocero = await this.governanceRoleRepo.findOne({
				where: [
					{
						user: { id: user.id },
						institute: { id: election.institute.id },
						year: election.year,
						active: true,
						roleCatalog: { code: 'VOCERO_CURSO' },
					},
					{
						user: { id: user.id },
						institute: { id: election.institute.id },
						year: election.year,
						active: true,
						roleCatalog: { code: 'VOCERO_GRADO' },
					},
				],
				relations: ['roleCatalog'],
			});
			if (!isVocero) {
				return {
					eligible: false,
					reason: 'Solo los voceros habilitados participan en esta votación.',
				};
			}
		}

		return { eligible: true };
	}

	private async assertVoterEligible(election: Election, user: User) {
		const check = await this.checkVoterEligibility(election, user);
		if (!check.eligible) {
			throw new ForbiddenException(check.reason);
		}
	}

	async findEligibleForUser(user: User, query: QueryElectionsDto) {
		const qb = this.electionRepo
			.createQueryBuilder('e')
			.leftJoinAndSelect('e.roleCatalog', 'roleCatalog')
			.leftJoinAndSelect('e.institute', 'institute')
			.leftJoinAndSelect('e.course', 'course')
			.leftJoinAndSelect('e.educationGradeLevel', 'gradeLevel')
			.leftJoinAndSelect('e.sede', 'sede')
			.leftJoinAndSelect('e.candidates', 'candidates')
			.where('e.status = :status', { status: ElectionStatus.OPEN })
			.orderBy('e.createdAt', 'DESC');

		if (query.instituteId) {
			qb.andWhere('e.instituteId = :instituteId', {
				instituteId: query.instituteId,
			});
		}
		if (query.year) {
			qb.andWhere('e.year = :year', { year: query.year });
		}

		const openElections = await qb.getMany();
		const now = new Date();
		const eligibleList: Election[] = [];
		for (const election of openElections) {
			if (election.closesAt && now > election.closesAt) {
				console.log(`[Elections] election ${election.id} skipped: closesAt (${election.closesAt}) < now`);
				continue;
			}
			const check = await this.checkVoterEligibility(election, user);
			if (check.eligible) {
				eligibleList.push(election);
			} else {
				console.log(`[Elections] user ${user.id} not eligible for election ${election.id} (${election.scope}): ${check.reason}`);
			}
		}
		return eligibleList;
	}

	async updateSchedule(
		electionId: number,
		dto: UpdateElectionScheduleDto,
		user: User,
	) {
		const election = await this.findOne(electionId);
		if (election.createdBy?.id !== user.id) {
			throw new ForbiddenException(
				'Solo quien creó la elección puede modificar su fecha de cierre.',
			);
		}
		if (election.status === ElectionStatus.CLOSED) {
			throw new BadRequestException(
				'La elección ya está cerrada.',
			);
		}
		if (dto.opensAt !== undefined) {
			election.opensAt = dto.opensAt ? new Date(dto.opensAt) : null;
		}
		if (dto.closesAt !== undefined) {
			election.closesAt = dto.closesAt ? new Date(dto.closesAt) : null;
		}
		return this.electionRepo.save(election);
	}

	async castVirtualVote(
		electionId: number,
		dto: CastVirtualVoteDto,
		user: User,
	) {
		const election = await this.findOne(electionId);
		if (election.status !== ElectionStatus.OPEN) {
			throw new BadRequestException('La elección no está abierta.');
		}
		const now = new Date();
		if (election.closesAt && now > election.closesAt) {
			throw new BadRequestException('La ventana de votación ya cerró.');
		}

		await this.assertVoterEligible(election, user);

		const isBlank = Boolean(dto.isBlankVote);
		if (isBlank && !election.allowBlankVote) {
			throw new BadRequestException(
				'El voto en blanco no está habilitado en esta elección.',
			);
		}

		let candidate: ElectionCandidate | null = null;
		if (!isBlank) {
			if (!dto.candidateId) {
				throw new BadRequestException('Debe seleccionar un candidato.');
			}
			candidate = await this.candidateRepo.findOne({
				where: {
					id: dto.candidateId,
					election: { id: electionId },
					active: true,
				},
			});
			if (!candidate) {
				throw new NotFoundException('Candidato no válido para esta elección.');
			}
		}

		const receiptCode = randomBytes(4).toString('hex').toUpperCase();

		await this.dataSource.transaction(async (manager) => {
			const existing = await manager.findOne(ElectionVoterRegistry, {
				where: { election: { id: electionId }, user: { id: user.id } },
			});
			if (existing) {
				throw new ConflictException('Ya registraste tu voto en esta elección.');
			}

			const registry = manager.create(ElectionVoterRegistry, {
				election: { id: electionId } as Election,
				user: { id: user.id } as User,
				channel: VoteChannel.VIRTUAL,
				receiptCode,
			});
			await manager.save(registry);

			const ballot = manager.create(ElectionBallot, {
				election: { id: electionId } as Election,
				candidate: candidate ? ({ id: candidate.id } as ElectionCandidate) : null,
				isBlankVote: isBlank || Boolean(candidate?.isBlankVote),
				isNullVote: false,
				channel: VoteChannel.VIRTUAL,
			});
			await manager.save(ballot);
		});

		return {
			message: 'Voto registrado de forma secreta.',
			receiptCode,
		};
	}

	async importOmrBatch(electionId: number, dto: ImportOmrBatchDto, user: User) {
		const election = await this.findOne(electionId);
		if (election.status !== ElectionStatus.OPEN) {
			throw new BadRequestException(
				'La elección debe estar abierta para importar lotes OMR.',
			);
		}
		if (!this.isGlobalDirective(user)) {
			if (!election.course) {
				throw new ForbiddenException('Sin permisos para importar lotes OMR.');
			}
			await this.assertCanManageCourse(user, election.course.id);
		}

		const batchReference =
			dto.batchReference || `OMR-${Date.now().toString(36).toUpperCase()}`;

		return this.dataSource.transaction(async (manager) => {
			if (dto.voterIds?.length) {
				for (const voterId of dto.voterIds) {
					const alreadyVoted = await manager.findOne(ElectionVoterRegistry, {
						where: { election: { id: electionId }, user: { id: voterId } },
					});
					if (alreadyVoted) {
						throw new ConflictException(
							`El estudiante ${voterId} ya tiene un voto registrado en esta elección.`,
						);
					}
					await manager.save(
						manager.create(ElectionVoterRegistry, {
							election: { id: electionId } as Election,
							user: { id: voterId } as User,
							channel: VoteChannel.OMR,
							receiptCode: `${batchReference}-${voterId}`,
						}),
					);
				}
			}

			const ballotsToSave = dto.ballots.map((item) =>
				manager.create(ElectionBallot, {
					election: { id: electionId } as Election,
					candidate:
						item.candidateId && !item.isBlankVote && !item.isNullVote
							? ({ id: item.candidateId } as ElectionCandidate)
							: null,
					isBlankVote: Boolean(item.isBlankVote),
					isNullVote: Boolean(item.isNullVote),
					channel: VoteChannel.OMR,
					batchReference,
				}),
			);

			await manager.save(ballotsToSave);

			return {
				batchReference,
				importedCount: ballotsToSave.length,
			};
		});
	}

	async getResults(electionId: number) {
		const election = await this.findOne(electionId);
		const ballots = await this.ballotRepo.find({
			where: { election: { id: electionId } },
			relations: ['candidate', 'candidate.student'],
		});

		const candidateCounts = new Map<number, number>();
		for (const c of election.candidates || []) {
			if (!c.isBlankVote) {
				candidateCounts.set(c.id, 0);
			}
		}

		let blankVotes = 0;
		let nullVotes = 0;
		let virtualVotes = 0;
		let omrVotes = 0;

		for (const b of ballots) {
			if (b.channel === VoteChannel.VIRTUAL) virtualVotes++;
			else omrVotes++;

			if (b.isNullVote) {
				nullVotes++;
			} else if (b.isBlankVote || b.candidate?.isBlankVote) {
				blankVotes++;
			} else if (b.candidate) {
				candidateCounts.set(
					b.candidate.id,
					(candidateCounts.get(b.candidate.id) || 0) + 1,
				);
			}
		}

		const candidates = (election.candidates || [])
			.filter((c) => !c.isBlankVote)
			.map((c) => ({
				candidateId: c.id,
				ballotNumber: c.ballotNumber,
				displayName: c.displayName,
				studentId: c.student?.id || null,
				votes: candidateCounts.get(c.id) || 0,
			}))
			.sort((a, b) => b.votes - a.votes);

		return {
			electionId: election.id,
			title: election.title,
			status: election.status,
			totalBallots: ballots.length,
			virtualVotes,
			omrVotes,
			blankVotes,
			nullVotes,
			candidates,
		};
	}

	async closeElection(electionId: number, user: User) {
		const election = await this.findOne(electionId);
		if (election.createdBy?.id !== user.id) {
			throw new ForbiddenException(
				'Solo quien creó la elección puede cerrarla.',
			);
		}
		if (election.status !== ElectionStatus.OPEN) {
			throw new BadRequestException(
				'Solo se pueden cerrar elecciones abiertas.',
			);
		}

		election.status = ElectionStatus.CLOSED;
		election.closedAt = new Date();
		await this.electionRepo.save(election);

		const results = await this.getResults(electionId);
		let assignedRole: StudentGovernanceRole | null = null;

		const topCandidate = results.candidates[0];
		if (
			election.isOfficialRole &&
			election.roleCatalog &&
			topCandidate?.studentId &&
			topCandidate.votes > 0
		) {
			// Garantizar que no quede ningún rol previo activo ligado a esta elección
			await this.governanceRoleRepo.update(
				{ sourceElection: { id: election.id }, active: true },
				{ active: false },
			);

			assignedRole = await this.governanceRoleRepo.save(
				this.governanceRoleRepo.create({
					user: { id: topCandidate.studentId } as User,
					institute: election.institute,
					year: election.year,
					roleCatalog: election.roleCatalog,
					course: election.course || null,
					educationGradeLevel: election.educationGradeLevel || null,
					area: election.area || null,
					sede: election.sede || null,
					sourceElection: election,
					assignedBy: { id: user.id } as User,
					active: true,
				}),
			);
		}

		return {
			results,
			assignedRole,
		};
	}

	async assignGovernanceRole(dto: AssignGovernanceRoleDto, user: User) {
		if (!this.isGlobalDirective(user)) {
			if (!dto.courseId) {
				throw new ForbiddenException(
					'Solo directivos pueden asignar cargos fuera de un curso.',
				);
			}
			await this.assertCanManageCourse(user, dto.courseId);
		}

		const roleCatalog = await this.catalogRepo.findOne({
			where: { id: dto.roleCatalogId, active: true },
		});
		if (!roleCatalog) {
			throw new NotFoundException('Cargo no encontrado en el catálogo.');
		}

		const role = this.governanceRoleRepo.create({
			user: { id: dto.userId } as User,
			institute: { id: dto.instituteId } as Institute,
			year: dto.year,
			roleCatalog,
			course: dto.courseId ? ({ id: dto.courseId } as Course) : null,
			educationGradeLevel: dto.educationGradeLevelId
				? ({ id: dto.educationGradeLevelId } as EducationGradeLevel)
				: null,
			area: dto.areaId ? ({ id: dto.areaId } as Area) : null,
			sede: dto.sedeId ? ({ id: dto.sedeId } as Sede) : null,
			assignedBy: { id: user.id } as User,
			active: true,
		});

		return this.governanceRoleRepo.save(role);
	}

	async revokeGovernanceRole(id: number, user: User) {
		const role = await this.governanceRoleRepo.findOne({
			where: { id },
			relations: ['course'],
		});
		if (!role) {
			throw new NotFoundException('Rol estudiantil no encontrado.');
		}
		if (!this.isGlobalDirective(user)) {
			if (!role.course) {
				throw new ForbiddenException('Sin permisos para revocar este rol.');
			}
			await this.assertCanManageCourse(user, role.course.id);
		}
		role.active = false;
		role.revokedAt = new Date();
		return this.governanceRoleRepo.save(role);
	}

	async getStudentGovernanceRoles(userId: number, year?: number) {
		const where: any = { user: { id: userId }, active: true };
		if (year) where.year = year;
		return this.governanceRoleRepo.find({
			where,
			relations: [
				'roleCatalog',
				'course',
				'educationGradeLevel',
				'area',
				'sede',
			],
			order: { assignedAt: 'DESC' },
		});
	}

	async getInstituteGovernanceRoles(instituteId: number, year?: number) {
		const where: any = { institute: { id: instituteId }, active: true };
		if (year) where.year = year;
		return this.governanceRoleRepo.find({
			where,
			relations: [
				'user',
				'roleCatalog',
				'course',
				'educationGradeLevel',
				'area',
				'sede',
			],
			order: { assignedAt: 'DESC' },
		});
	}

	async hasVoted(electionId: number, userId: number) {
		const record = await this.voterRegistryRepo.findOne({
			where: { election: { id: electionId }, user: { id: userId } },
		});
		return {
			hasVoted: Boolean(record),
			receiptCode: record?.receiptCode || null,
			votedAt: record?.votedAt || null,
		};
	}
}
