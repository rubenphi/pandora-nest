import {
	Column,
	CreateDateColumn,
	Entity,
	PrimaryGeneratedColumn,
	DeleteDateColumn,
	UpdateDateColumn,
} from 'typeorm';

@Entity()
export class BrandingAudit {
  @PrimaryGeneratedColumn('increment')
  id: number;

  @Column({ type: 'varchar' })
  action: string;

  @Column({ type: 'int', nullable: true })
  actorId: number | null;

  @Column({ type: 'varchar', nullable: true })
  actorRole: string | null;

  @Column({ type: 'int', nullable: true })
  instituteId: number | null;

  @Column({ type: 'varchar', nullable: true })
  result: string | null;

  @Column({ type: 'text', nullable: true })
  detail: string | null;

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
