import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	UpdateDateColumn,
	OneToMany,
	BeforeInsert,
	BeforeUpdate,
	JoinTable,
	ManyToOne,
	DeleteDateColumn,
} from 'typeorm';
import { Lesson } from 'src/modules/lessons/lesson.entity';
import { UserToCourse } from './userToCourse.entity';
import { UserToGroup } from './userToGroup.entity';
import { Answer } from 'src/modules/answers/answer.entity';
import { hash } from 'bcryptjs';
import { Institute } from '../institutes/institute.entity';
import { StudentCriterionScore } from '../student-criterion-scores/student-criterion-score.entity';
import { DEFAULT_DOCUMENT_TYPE } from 'src/common/vars/document-types';
//estamos en autenticacion
@Entity()
export class User {
	@PrimaryGeneratedColumn('increment')
	id: number;
	@Column({ nullable: false })
	name: string;
	@Column({ nullable: false })
	lastName: string;
	@Column({ nullable: true })
	email: string;
	@Column({ type: 'int', nullable: false })
	code: number;
	/** Número de documento de identidad. Históricamente equivale al código. */
	@Column({ type: 'varchar', nullable: true })
	document: string;
	/** Valor del select #iTDoc: 0 DI, 1 RC, 2 TI, ... */
	@Column({ type: 'varchar', nullable: false, default: DEFAULT_DOCUMENT_TYPE })
	documentType: string;
	@Column({ nullable: true })
	telephone: string;
	@ManyToOne(() => Institute)
	@JoinTable({ name: 'instituteId' })
	institute: Institute;
	@Column({ nullable: false })
	exist: boolean;
	@Column({ nullable: false, default: 'user' })
	rol: string;
	@Column({ nullable: false, select: false })
	password: string;
	@OneToMany(() => Lesson, (lesson) => lesson.author)
	lessons: Lesson[];
	@OneToMany(() => UserToCourse, (userToCourse) => userToCourse.user)
	courses: UserToCourse[];
	@OneToMany(() => UserToGroup, (userToGroup) => userToGroup.user)
	groups: UserToGroup[];
	@OneToMany(() => Answer, (answer) => answer.user)
	answers: Answer[];

	@OneToMany(() => StudentCriterionScore, (score) => score.student)
	studentCriterionScores: StudentCriterionScore[];

	@OneToMany(() => StudentCriterionScore, (score) => score.gradedBy)
	gradedCriterionScores: StudentCriterionScore[];
	@CreateDateColumn()
	createdAt: Date;
	@UpdateDateColumn()
	updatedAt: Date;
	@BeforeInsert()
	@BeforeUpdate()
	async hashPassword() {
		if (!this.password || /^\$2[abxy]\$\d{2}\$/.test(this.password)) {
			return;
		}
		this.password = await hash(this.password, 10);
	}

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	/** Código local por institución para tarjetas marcadoras 6×6 (1..65280). */
	@Column({ type: 'int', nullable: true })
	markerCode?: number | null;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
