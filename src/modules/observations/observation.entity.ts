import {
	Entity,
	PrimaryGeneratedColumn,
	Column,
	ManyToOne,
	OneToOne,
	JoinColumn,
	CreateDateColumn,
	UpdateDateColumn,
	DeleteDateColumn,
} from 'typeorm';
import { Course } from '../courses/course.entity';
import { Area } from '../areas/area.entity';
import { User } from '../users/user.entity';
import { ObservationDescargo } from './descargo.entity';

export enum EstadoCaso {
	ABIERTO = 'Abierto',
	SEGUIMIENTO = 'Seguimiento',
	CERRADO = 'Cerrado',
}

export enum TipoObservacion {
	POSITIVA = 'Positiva',
	CONVIVENCIA = 'Convivencia',
}

@Entity('observaciones')
export class Observation {
	@PrimaryGeneratedColumn('increment')
	id: number;

	@Column({ type: 'varchar', length: 10 })
	fecha: string; // YYYY-MM-DD

	@Column({ type: 'text' })
	texto: string;

	@Column({
		type: 'simple-enum',
		enum: TipoObservacion,
		default: TipoObservacion.CONVIVENCIA,
	})
	tipo: TipoObservacion;

	@Column({ type: 'text', nullable: true })
	accionesPedagogicas: string | null;

	@Column({ type: 'text', nullable: true })
	seguimiento: string | null;

	@Column({ type: 'text', nullable: true })
	resultadoObtenido: string | null;

	@Column({
		type: 'simple-enum',
		enum: EstadoCaso,
		default: EstadoCaso.ABIERTO,
	})
	estado: EstadoCaso;

	@ManyToOne(() => User, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'estudianteId' })
	estudiante: User;

	@ManyToOne(() => Course, { onDelete: 'CASCADE' })
	@JoinColumn({ name: 'cursoId' })
	curso: Course;

	@ManyToOne(() => Area, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'areaId' })
	area: Area | null;

	@ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
	@JoinColumn({ name: 'autorId' })
	autor: User | null;

	@OneToOne(() => ObservationDescargo, (descargo) => descargo.observacion, {
		cascade: true,
		nullable: true,
	})
	descargo: ObservationDescargo | null;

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
