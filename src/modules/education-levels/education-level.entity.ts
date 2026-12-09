import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	OneToMany,
	DeleteDateColumn,
} from 'typeorm';
import { EducationGradeLevel } from './education-grade-level.entity';

@Entity()
export class EducationLevel {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ nullable: false, unique: true })
	code: string;

	@Column({ nullable: false })
	name: string;

	@Column({ type: 'int', nullable: false })
	order: number;

	@Column({ nullable: false, default: true })
	exist: boolean;

	@OneToMany(() => EducationGradeLevel, (gradeLevel) => gradeLevel.educationLevel)
	gradeLevels: EducationGradeLevel[];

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
