import {
	Column,
	Entity,
	JoinColumn,
	ManyToOne,
	PrimaryGeneratedColumn,
	DeleteDateColumn,
	UpdateDateColumn,
} from 'typeorm';
import { Poll } from './poll.entity';

@Entity({ name: 'poll_options' })
export class PollOption {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column()
	text: string;

	@ManyToOne(() => Poll, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'pollId' })
	poll: Poll;

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@UpdateDateColumn()
	updatedAt?: Date;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
