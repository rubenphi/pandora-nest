import {
	Column,
	CreateDateColumn,
	Entity,
	JoinColumn,
	ManyToOne,
	PrimaryGeneratedColumn,
	Unique,
	DeleteDateColumn,
	UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/user.entity';
import { Election } from './election.entity';

export enum VoteChannel {
	VIRTUAL = 'VIRTUAL',
	OMR = 'OMR',
}

@Entity({ name: 'election_voter_registry' })
@Unique(['election', 'user'])
export class ElectionVoterRegistry {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(() => Election, { nullable: false, onDelete: 'CASCADE' })
	@JoinColumn({ name: 'electionId' })
	election: Election;

	@ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
	@JoinColumn({ name: 'userId' })
	user: User;

	@Column({
		type: 'simple-enum',
		enum: VoteChannel,
		default: VoteChannel.VIRTUAL,
	})
	channel: VoteChannel;

	@Column()
	receiptCode: string;

	@CreateDateColumn()
	votedAt: Date;

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@UpdateDateColumn()
	updatedAt?: Date;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
