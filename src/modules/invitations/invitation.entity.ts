import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	ManyToOne,
	JoinColumn,
	DeleteDateColumn,
} from 'typeorm';

import { Institute } from '../institutes/institute.entity';
import { User } from '../users/user.entity';
import { InvitationScope } from './invitation-scopes';

@Entity()
export class Invitation {
	@PrimaryGeneratedColumn('increment')
	id: number;
	@Column({ nullable: false, unique: true })
	code: string;
	@Column({ nullable: false })
	expirationDate: string;
	@ManyToOne(() => Institute, (institute) => institute.invitations)
	@JoinColumn({ name: 'instituteId' })
	institute: Institute;
	@Column({ nullable: false })
	valid: boolean;
	@Column({ nullable: false })
	exist: boolean;
	/** Propósito del código (plan 22). Obligatorio, sin alcance comodín. */
	@Column({ type: 'varchar', nullable: false, default: InvitationScope.StudentRegistration })
	scope: InvitationScope;
	/** Dueño de la autorización: siempre quien la creó. */
	@ManyToOne(() => User)
	@JoinColumn({ name: 'createdById' })
	createdBy: User;
	@Column({ nullable: false })
	createdById: number;
	/** Fecha de consumo; un código solo se usa una vez. */
	@Column({ type: 'datetime', nullable: true })
	usedAt: Date | null;
	/** Entidad destino opcional (quiz, actividad, grupo, observación...). */
	@Column({ type: 'varchar', nullable: true })
	targetId: string | null;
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
