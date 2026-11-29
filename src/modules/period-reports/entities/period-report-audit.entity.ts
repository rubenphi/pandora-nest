import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';

@Entity()
export class PeriodReportAudit {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ type: 'varchar' })
	action: string;

	@Column({ type: 'int', nullable: true })
	actorId: number | null;

	@Column({ type: 'varchar', nullable: true })
	actorRole: string | null;

	@Column({ type: 'int', nullable: true })
	instituteId: number | null;

	@Column({ type: 'int', nullable: true })
	courseId: number | null;

	@Column({ type: 'int', nullable: true })
	periodId: number | null;

	@Column({ type: 'int', nullable: true })
	year: number | null;

	@Column({ type: 'int', nullable: true })
	studentId: number | null;

	@Column({ type: 'varchar', nullable: true })
	targetId: string | null;

	@Column({ type: 'varchar', nullable: true })
	result: string | null;

	@Column({ type: 'text', nullable: true })
	detail: string | null;

	@CreateDateColumn()
	createdAt: Date;
}
