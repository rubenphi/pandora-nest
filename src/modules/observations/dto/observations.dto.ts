import { Type } from 'class-transformer';
import {
	IsEnum,
	IsInt,
	IsNotEmpty,
	IsOptional,
	IsString,
	Matches,
} from 'class-validator';
import { EstadoCaso, TipoObservacion } from '../observation.entity';

export class CreateObservationDto {
	@IsString()
	@Matches(/^\d{4}-\d{2}-\d{2}$/, {
		message: 'fecha debe tener formato YYYY-MM-DD',
	})
	fecha: string;

	@IsString()
	@IsNotEmpty()
	texto: string;

	@IsOptional()
	@IsEnum(TipoObservacion)
	tipo?: TipoObservacion;

	@IsOptional()
	@IsString()
	accionesPedagogicas?: string | null;

	@IsOptional()
	@IsString()
	seguimiento?: string | null;

	@IsInt()
	estudianteId: number;

	@IsInt()
	cursoId: number;

	@IsOptional()
	@IsInt()
	areaId?: number | null;
}

export class UpdateObservationDto {
	@IsOptional()
	@Matches(/^\d{4}-\d{2}-\d{2}$/, {
		message: 'fecha debe tener formato YYYY-MM-DD',
	})
	fecha?: string;

	@IsOptional()
	@IsString()
	@IsNotEmpty()
	texto?: string;

	@IsOptional()
	@IsString()
	accionesPedagogicas?: string | null;

	@IsOptional()
	@IsString()
	seguimiento?: string | null;

	@IsOptional()
	@IsEnum(EstadoCaso)
	estado?: EstadoCaso;

	@IsOptional()
	@IsInt()
	estudianteId?: number;

	@IsOptional()
	@IsInt()
	cursoId?: number;

	@IsOptional()
	@IsInt()
	areaId?: number | null;
}

export class SaveDescargoDto {
	@IsOptional()
	@IsString()
	texto?: string | null;

	@IsOptional()
	@IsString()
	compromisos?: string | null;

	@IsOptional()
	@Matches(/^\d{4}-\d{2}-\d{2}$/, {
		message: 'fechaRespuesta debe tener formato YYYY-MM-DD',
	})
	fechaRespuesta?: string | null;

	@IsOptional()
	@IsString()
	authCode?: string;
}

export class CloseObservationDto {
	@IsString()
	@IsNotEmpty()
	resultadoObtenido: string;
}

export class QueryObservationDto {
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	cursoId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	estudianteId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	areaId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	autorId?: number;

	@IsOptional()
	@IsString()
	fecha?: string;

	@IsOptional()
	@IsString()
	texto?: string;

	@IsOptional()
	@IsEnum(EstadoCaso)
	estado?: EstadoCaso;

	@IsOptional()
	@IsEnum(TipoObservacion)
	tipo?: TipoObservacion;
}
