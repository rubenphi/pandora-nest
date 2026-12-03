import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

export class UpdateWatermarkDto {
  @ApiPropertyOptional({ enum: ['none', 'text', 'image'] })
  @IsOptional()
  @IsIn(['none', 'text', 'image'])
  mode?: 'none' | 'text' | 'image';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  text?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0.05)
  @Max(0.2)
  opacity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  rotation?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(1)
  scale?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  repeat?: boolean;
}

export class UpdateSignaturesDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  rector?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  director?: string | null;
}

export class UpdateBrandingApplyToDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  officialReports?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  annualReports?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  sheets?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  lists?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  lessonPlans?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  generatedReports?: boolean;
}

export class UpdateBrandingDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(HEX_COLOR, { message: 'primaryColor debe tener formato #RRGGBB' })
  primaryColor?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(HEX_COLOR, { message: 'secondaryColor debe tener formato #RRGGBB' })
  secondaryColor?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  municipality?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  website?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  accessKey?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  daneCode?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  nit?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  icfesCode?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  resolutionText?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  jornada?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  address?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  phone?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  rectorName?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  rectorDocument?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  rectorTitle?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  secretaryName?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  secretaryDocument?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  secretaryTitle?: string | null;

  @ApiPropertyOptional({ type: UpdateWatermarkDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateWatermarkDto)
  watermark?: UpdateWatermarkDto;

  @ApiPropertyOptional({ type: UpdateSignaturesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateSignaturesDto)
  signatures?: UpdateSignaturesDto;

  @ApiPropertyOptional({ type: UpdateBrandingApplyToDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateBrandingApplyToDto)
  applyTo?: UpdateBrandingApplyToDto;
}
