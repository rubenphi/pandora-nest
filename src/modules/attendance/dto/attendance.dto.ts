import {
	IsArray,
	IsBoolean,
	IsEnum,
	IsInt,
	IsNotEmpty,
	IsOptional,
	IsString,
	Matches,
	ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { AttendanceScope } from '../attendance-session.entity';
import { AttendanceStatus } from '../attendance-record.entity';

export class AttendanceRecordItemDto {
	@IsInt()
	studentId: number;

	@IsEnum(AttendanceStatus)
	status: AttendanceStatus;

	@IsOptional()
	@IsString()
	eventTime?: string | null;

	@IsOptional()
	@IsBoolean()
	scannedByMarker?: boolean;

	@IsOptional()
	@IsString()
	note?: string | null;
}

export class SaveAttendanceSessionDto {
	@IsEnum(AttendanceScope)
	scope: AttendanceScope;

	@IsString()
	@IsNotEmpty()
	@Matches(/^\d{4}-\d{2}-\d{2}$/, {
		message: 'date debe tener formato YYYY-MM-DD',
	})
	date: string;

	@IsOptional()
	@IsString()
	@Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
		message: 'closingTime debe tener formato HH:mm',
	})
	closingTime?: string | null;

	@IsOptional()
	@IsString()
	@Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
		message: 'startTime debe tener formato HH:mm',
	})
	startTime?: string | null;

	@IsInt()
	year: number;

	@IsInt()
	courseId: number;

	@IsOptional()
	@IsInt()
	lessonId?: number | null;

	@IsOptional()
	@IsString()
	authCode?: string;

	@IsArray()
	@ValidateNested({ each: true })
	@Type(() => AttendanceRecordItemDto)
	records: AttendanceRecordItemDto[];
}

export class QueryAttendanceDto {
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	courseId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	year?: number;

	@IsOptional()
	@IsString()
	date?: string;

	@IsOptional()
	@IsEnum(AttendanceScope)
	scope?: AttendanceScope;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	lessonId?: number;

	@IsOptional()
	@IsString()
	@Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
		message: 'startTime debe tener formato HH:mm',
	})
	startTime?: string;
}
