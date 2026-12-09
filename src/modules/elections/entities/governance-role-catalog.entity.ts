import {
	Column,
	CreateDateColumn,
	Entity,
	PrimaryGeneratedColumn,
	UpdateDateColumn,
	DeleteDateColumn,
} from 'typeorm';

export enum GovernanceRoleCategory {
	GOBIERNO_ESCOLAR = 'GOBIERNO_ESCOLAR',
	MESA_DIRECTIVA = 'MESA_DIRECTIVA',
	MONITORIA = 'MONITORIA',
}

export enum GovernanceRoleScope {
	INSTITUTE = 'INSTITUTE',
	SEDE = 'SEDE',
	GRADE_LEVEL = 'GRADE_LEVEL',
	COURSE = 'COURSE',
	AREA = 'AREA',
	COUNCIL = 'COUNCIL',
}

export enum GovernanceAssignmentMethod {
	VOTE = 'VOTE',
	DESIGNATION = 'DESIGNATION',
	BOTH = 'BOTH',
}

@Entity({ name: 'governance_role_catalog' })
export class GovernanceRoleCatalog {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ unique: true })
	code: string;

	@Column()
	name: string;

	@Column({
		type: 'simple-enum',
		enum: GovernanceRoleCategory,
	})
	category: GovernanceRoleCategory;

	@Column({
		type: 'simple-enum',
		enum: GovernanceRoleScope,
	})
	scope: GovernanceRoleScope;

	@Column({ type: 'int', default: 1 })
	maxSlots: number;

	@Column({
		type: 'simple-enum',
		enum: GovernanceAssignmentMethod,
		default: GovernanceAssignmentMethod.BOTH,
	})
	assignmentMethod: GovernanceAssignmentMethod;

	@Column({ nullable: true })
	requiresGradeCode: string;

	@Column({ default: false })
	requiresCouncilMember: boolean;

	@Column({ default: true })
	active: boolean;

	@CreateDateColumn()
	createdAt: Date;

	@UpdateDateColumn()
	updatedAt: Date;

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
