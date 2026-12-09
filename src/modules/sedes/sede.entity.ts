import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	OneToMany,
	ManyToOne,
	JoinColumn,
	DeleteDateColumn,
} from 'typeorm';

import { Course } from '../courses/course.entity';
import { Institute } from '../institutes/institute.entity';

@Entity()
export class Sede {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ nullable: false })
	name: string;

	/** Código DANE de la sede (12 dígitos). */
	@Column({ type: 'varchar', length: 12, nullable: false })
	daneCode: string;

	@ManyToOne(() => Institute, (institute) => institute.sedes, {
		onDelete: 'CASCADE',
	})
	@JoinColumn({ name: 'instituteId' })
	institute: Institute;

	@OneToMany(() => Course, (course) => course.sede)
	courses: Course[];

	@Column({ nullable: false })
	exist: boolean;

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
