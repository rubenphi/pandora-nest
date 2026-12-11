import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	CreateDateColumn,
} from 'typeorm';

@Entity({ name: 'sync_file_manifest' })
export class SyncFileManifest {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ type: 'int', nullable: true })
	instituteId: number | null;

	@Column({ type: 'varchar', length: 64, unique: true })
	sha256: string;

	@Column({ type: 'varchar', length: 500 })
	relativePath: string;

	@Column({ type: 'varchar', length: 255, nullable: true })
	filename: string | null;

	@Column({ type: 'varchar', length: 120, nullable: true })
	mimeType: string | null;

	@Column({ type: 'int', default: 0 })
	size: number;

	@Column({ type: 'int', nullable: true })
	year: number | null;

	@Column({ type: 'varchar', length: 64, nullable: true })
	moduleName: string | null;

	@Column({ type: 'varchar', length: 80, nullable: true })
	entityName: string | null;

	@Column({ type: 'varchar', length: 64, nullable: true })
	entitySyncUuid: string | null;

	@Column({ type: 'boolean', default: false })
	uploadedToTarget: boolean;

	@Column({ type: 'text', nullable: true })
	uploadedTargetsJson: string | null;

	@CreateDateColumn()
	createdAt: Date;
}
