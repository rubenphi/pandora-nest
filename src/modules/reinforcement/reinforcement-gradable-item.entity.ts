import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	ManyToOne,
	JoinColumn,
	DeleteDateColumn,
	UpdateDateColumn,
} from 'typeorm';
import { Reinforcement } from './reinforcement.entity';
import { GRADABLE_ENTITIES } from '../grades/grade.entity';

@Entity()
export class ReinforcementGradableItem {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@ManyToOne(
		() => Reinforcement,
		(reinforcement) => reinforcement.gradableItems,
	)
	@JoinColumn({ name: 'reinforcementId' })
	reinforcement: Reinforcement;

	@Column()
	reinforcementId: number;

	@Column()
	gradableId: number;

	@Column({ type: 'simple-enum', enum: GRADABLE_ENTITIES })
	gradableType: string;

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@UpdateDateColumn()
	updatedAt?: Date;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
