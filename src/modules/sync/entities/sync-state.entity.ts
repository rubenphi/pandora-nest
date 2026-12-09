import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'sync_state' })
export class SyncState {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ type: 'varchar', length: 180, unique: true })
	targetId: string;

	@Column({ type: 'varchar', length: 20 })
	targetType: 'lan' | 'cloud';

	@Column({ type: 'varchar', length: 255 })
	targetUrl: string;

	@Column({ nullable: true })
	lastPullAt: Date | null;

	@Column({ nullable: true })
	lastPushAt: Date | null;

	@UpdateDateColumn()
	updatedAt: Date;
}
