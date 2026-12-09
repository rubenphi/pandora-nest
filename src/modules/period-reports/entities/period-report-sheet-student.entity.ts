import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	ManyToOne,
	JoinColumn,
	Index,
	DeleteDateColumn,
} from 'typeorm';
import { User } from '../../users/user.entity';
import { PeriodReportSheet } from './period-report-sheet.entity';

@Entity()
@Index(['sheet', 'student'], { unique: true })
export class PeriodReportSheetStudent {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(() => PeriodReportSheet, (sheet) => sheet.students, {
		onDelete: 'CASCADE',
	})
	@JoinColumn({ name: 'sheetId' })
	sheet: PeriodReportSheet;

	@ManyToOne(() => User)
	@JoinColumn({ name: 'studentId' })
	student: User;

	@Column({ type: 'float', nullable: true })
	reportedAverage: number | null;

	@Column({ type: 'float', nullable: true })
	sourceAverage: number | null;

	@Column({ type: 'int', nullable: true })
	judgmentCode: number | null;

	@Column({ type: 'int', nullable: true })
	judgmentCode2: number | null;

	@Column({ type: 'float', nullable: true })
	remedialGrade: number | null;

	@Column({ type: 'boolean', default: false })
	editedByCoordinator: boolean;

	@ManyToOne(() => User, { nullable: true })
	@JoinColumn({ name: 'coordinatorEditedById' })
	coordinatorEditedBy: User | null;

	@Column({ type: 'datetime', nullable: true })
	coordinatorEditedAt: Date | null;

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
