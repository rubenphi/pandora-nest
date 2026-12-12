import {
	Column,
	CreateDateColumn,
	Entity,
	OneToMany,
	PrimaryGeneratedColumn,
	UpdateDateColumn,
	DeleteDateColumn,
} from 'typeorm';
import { SurveyResponse } from './survey-response.entity';

@Entity({ name: 'survey_templates' })
export class SurveyTemplate {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column()
	name: string;

	@Column({ unique: true })
	slug: string;

	@Column({ default: 1 })
	version: number;

	@Column({ type: 'simple-json' })
	questionsConfig: Record<string, any>;

	@Column({ default: true })
	active: boolean;

	@Column({ type: 'varchar', length: 24, default: 'private' })
	visibility: 'private' | 'teachers' | 'institutional';

	@Column({ default: false })
	allowCollaboratorsEdit: boolean;

	@Column({ type: 'integer', nullable: true })
	createdById?: number | null;

	@Column({ type: 'varchar', length: 120, nullable: true })
	createdByName?: string | null;

	@Column({ type: 'integer', nullable: true })
	instituteId?: number | null;

	@CreateDateColumn()
	createdAt: Date;

	@UpdateDateColumn()
	updatedAt: Date;

	@OneToMany(() => SurveyResponse, (response) => response.template)
	responses: SurveyResponse[];

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
