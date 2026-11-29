import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

/** Bitácora de emisión, consulta, consumo y gestión de códigos (plan 22). */
@Entity()
export class InvitationAudit {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ type: 'varchar', nullable: false })
	action: string;

	@Column({ type: 'varchar', nullable: true })
	code: string | null;

	@Column({ type: 'varchar', nullable: false })
	scope: string;

	@Column({ nullable: true })
	actorId: number | null;

	@Column({ type: 'varchar', nullable: true })
	actorRole: string | null;

	@Column({ nullable: true })
	ownerId: number | null;

	@Column({ nullable: true })
	instituteId: number | null;

	@Column({ type: 'varchar', nullable: true })
	targetId: string | null;

	@Column({ type: 'varchar', nullable: true })
	result: string | null;

	@Column({ type: 'varchar', nullable: true })
	detail: string | null;

	@CreateDateColumn()
	createdAt: Date;
}
