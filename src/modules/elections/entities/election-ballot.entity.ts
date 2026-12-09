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
import { ElectionCandidate } from './election-candidate.entity';
import { Election } from './election.entity';
import { VoteChannel } from './election-voter-registry.entity';

/**
 * Papeleta secreta: no almacena referencia al votante (userId)
 * para garantizar el secreto del voto en modalidad virtual y OMR.
 */
@Entity({ name: 'election_ballots' })
export class ElectionBallot {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(() => Election, { nullable: false, onDelete: 'CASCADE' })
	@JoinColumn({ name: 'electionId' })
	election: Election;

	@ManyToOne(() => ElectionCandidate, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'candidateId' })
	candidate: ElectionCandidate;

	@Column({ default: false })
	isBlankVote: boolean;

	@Column({ default: false })
	isNullVote: boolean;

	@Column({
		type: 'simple-enum',
		enum: VoteChannel,
		default: VoteChannel.VIRTUAL,
	})
	channel: VoteChannel;

	@Column({ nullable: true })
	batchReference: string;

	@CreateDateColumn()
	castAt: Date;

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@UpdateDateColumn()
	updatedAt?: Date;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
