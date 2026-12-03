import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsInt, IsNumber, IsOptional, IsString, ValidateNested } from 'class-validator';

export class PeriodReportSheetStudentDto {
	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	studentId: number;

	@ApiProperty({ required: false })
	@IsOptional()
	@Type(() => Number)
	@IsNumber()
	reportedAverage?: number | null;

	@ApiProperty({ required: false })
	@IsOptional()
	@Type(() => Number)
	@IsNumber()
	judgmentCode?: number | null;

	@ApiProperty({ required: false })
	@IsOptional()
	@Type(() => Number)
	@IsNumber()
	judgmentCode2?: number | null;

	@ApiProperty({ required: false })
	@IsOptional()
	@Type(() => Number)
	@IsNumber()
	remedialGrade?: number | null;
}

export class SubmitPeriodReportSheetDto {
	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	courseId: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	periodId: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	areaId: number;

	@ApiProperty()
	@Type(() => Number)
	@IsInt()
	year: number;

	@ApiProperty({ type: [PeriodReportSheetStudentDto], required: false })
	@IsOptional()
	@IsArray()
	@ValidateNested({ each: true })
	@Type(() => PeriodReportSheetStudentDto)
	students?: PeriodReportSheetStudentDto[];

	@ApiProperty({ required: false, description: 'Authorization code for locked periods' })
	@IsOptional()
	@IsString()
	authCode?: string;
}
