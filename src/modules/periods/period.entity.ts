import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	OneToMany,
	JoinTable,
	ManyToOne,
	JoinColumn,
	DeleteDateColumn,
} from 'typeorm';

import { Lesson } from 'src/modules/lessons/lesson.entity';
import { UserToGroup } from '../users/userToGroup.entity';
import { Institute } from '../institutes/institute.entity';

@Entity()
export class Period {
	@PrimaryGeneratedColumn('increment')
	id: number;
	@Column({ nullable: false })
	name: string;
	@Column({ nullable: false })
	exist: boolean;
	@OneToMany(() => Lesson, (lesson) => lesson.period)
	lessons: Lesson[];
	@ManyToOne(() => Institute, (institute) => institute.periods)
	@JoinColumn({ name: 'instituteId' })
	institute: Institute;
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
