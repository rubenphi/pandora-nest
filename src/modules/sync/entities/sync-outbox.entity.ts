import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
	Index,
} from 'typeorm';

export type SyncOperation = 'INSERT' | 'UPDATE' | 'DELETE';

@Entity({ name: 'sync_outbox' })
export class SyncOutbox {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Index()
	@Column({ type: 'varchar', length: 100 })
	entityName: string;

	@Column({ type: 'int', nullable: true })
	recordId: number | null;

	@Index()
	@Column({ type: 'varchar', length: 36 })
	syncUuid: string;

	@Column({ type: 'varchar', length: 16 })
	operation: SyncOperation;

	@Column({ type: 'text' })
	payloadJson: string;

	@CreateDateColumn()
	createdAt: Date;

	@Index()
	@Column({ nullable: true })
	syncedAt: Date | null;
}
