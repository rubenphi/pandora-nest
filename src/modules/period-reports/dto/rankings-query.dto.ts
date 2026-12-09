import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Min } from 'class-validator';
import { SabanaQueryDto } from './sabana-query.dto';

export class RankingsQueryDto extends SabanaQueryDto {
	@ApiProperty({ required: false, description: 'Área/asignatura específica; si se omite rankea por promedio general' })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	areaId?: number;

	@ApiProperty({ required: false, description: 'Incluir estudiantes con notas parciales si no tienen todas las áreas' })
	@IsOptional()
	@Transform(({ value }) => value === true || value === 'true' || value === '1')
	@IsBoolean()
	includePartial?: boolean;

	@ApiProperty({ required: false, description: 'Límite de puestos a retornar (ej. 10 o 20)' })
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	@Min(1)
	limit?: number;
}
