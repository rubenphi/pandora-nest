import {
	Column,
	CreateDateColumn,
	Entity,
	JoinColumn,
	ManyToOne,
	PrimaryGeneratedColumn,
	DeleteDateColumn,
	UpdateDateColumn,
} from 'typeorm';
import { SurveyTemplate } from './survey-template.entity';

@Entity({ name: 'survey_sessions' })
export class SurveySession {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(() => SurveyTemplate, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'templateId' })
	template: SurveyTemplate;

	@Column()
	year: number;

	@Column()
	label: string;

	@Column({ type: 'date', nullable: true })
	sessionDate?: string;

	@Column({ type: 'integer', nullable: true })
	createdById?: number | null;

	@Column({ type: 'integer', nullable: true })
	instituteId?: number | null;

	@CreateDateColumn()
	createdAt: Date;

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@UpdateDateColumn()
	updatedAt?: Date;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
