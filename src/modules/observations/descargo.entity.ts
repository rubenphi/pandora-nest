import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	OneToOne,
	ManyToOne,
	JoinColumn,
	CreateDateColumn,
	UpdateDateColumn,
	DeleteDateColumn,
} from 'typeorm';
import { User } from '../users/user.entity';
import { Observation } from './observation.entity';

@Entity('observaciones_descargos')
export class ObservationDescargo {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@OneToOne(() => Observation, (observacion) => observacion.descargo, {
		onDelete: 'CASCADE',
	})
	@JoinColumn({ name: 'observacionId' })
	observacion: Observation;

	@Column({ type: 'text', nullable: true })
	texto: string | null;

	@Column({ type: 'text', nullable: true })
	compromisos: string | null;

	@Column({ type: 'varchar', length: 10, nullable: true })
	fechaRespuesta: string | null; // YYYY-MM-DD (opcional, la escribe quien responde)

	@ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'respondedById' })
	respondedBy: User | null;

	@CreateDateColumn()
	createdAt: Date;

	@UpdateDateColumn()
	updatedAt: Date;

	@Column({ type: 'varchar', length: 36, nullable: true })
	syncUuid?: string;

	@Column({ type: 'varchar', length: 64, nullable: true })
	originDeviceId?: string;

	@DeleteDateColumn({ nullable: true })
	deletedAt?: Date | null;
}
