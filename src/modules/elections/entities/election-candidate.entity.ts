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
import { User } from '../../users/user.entity';
import { Election } from './election.entity';

@Entity({ name: 'election_candidates' })
export class ElectionCandidate {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(() => Election, (election) => election.candidates, {
		nullable: false,
		onDelete: 'CASCADE',
	})
	@JoinColumn({ name: 'electionId' })
	election: Election;

	@ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'studentId' })
	student: User;

	@Column({ nullable: true })
	displayName: string;

	@Column({ type: 'int', default: 1 })
	ballotNumber: number;

	@Column({ nullable: true })
	slogan: string;

	@Column({ type: 'text', nullable: true })
	proposal: string;

	@Column({ type: 'text', nullable: true })
	photoUrl: string;

	@Column({ nullable: true })
	partyColor: string;

	@Column({ nullable: true })
	partySymbol: string;

	@Column({ default: false })
	isBlankVote: boolean;

	@Column({ default: true })
	active: boolean;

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
