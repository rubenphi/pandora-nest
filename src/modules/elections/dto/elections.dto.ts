import {
	ArrayMinSize,
	IsArray,
	IsBoolean,
	IsDateString,
	IsEnum,
	IsInt,
	IsOptional,
	IsString,
	Max,
	Min,
	ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
	ElectionScope,
	MultiSalonVoceroPhase,
} from '../entities/election.entity';

export class CreateElectionDto {
	@IsString()
	title: string;

	@IsOptional()
	@IsString()
	description?: string;

	@Type(() => Number)
	@IsInt()
	year: number;

	@IsEnum(ElectionScope)
	scope: ElectionScope;

	@IsOptional()
	@IsBoolean()
	isOfficialRole?: boolean;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	roleCatalogId?: number;

	@Type(() => Number)
	@IsInt()
	instituteId: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	sedeId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	educationGradeLevelId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	courseId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	areaId?: number;

	@IsOptional()
	@IsBoolean()
	allowBlankVote?: boolean;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	@Min(0)
	@Max(100)
	quorumPercent?: number;

	@IsOptional()
	@IsEnum(MultiSalonVoceroPhase)
	multiSalonVoceroPhase?: MultiSalonVoceroPhase;

	@IsOptional()
	@IsDateString()
	opensAt?: string;

	@IsOptional()
	@IsDateString()
	closesAt?: string;
}

export class UpdateElectionDto {
	@IsOptional()
	@IsString()
	title?: string;

	@IsOptional()
	@IsString()
	description?: string;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	year?: number;

	@IsOptional()
	@IsEnum(ElectionScope)
	scope?: ElectionScope;

	@IsOptional()
	@IsBoolean()
	isOfficialRole?: boolean;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	roleCatalogId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	instituteId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	sedeId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	educationGradeLevelId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	courseId?: number;

	@IsOptional()
	@IsBoolean()
	allowBlankVote?: boolean;

	@IsOptional()
	@IsDateString()
	closesAt?: string | null;
}

export class AddCandidateDto {
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	studentId?: number;

	@IsOptional()
	@IsString()
	displayName?: string;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	@Min(1)
	ballotNumber?: number;

	@IsOptional()
	@IsString()
	slogan?: string;

	@IsOptional()
	@IsString()
	proposal?: string;

	@IsOptional()
	@IsString()
	photoUrl?: string;

	@IsOptional()
	@IsString()
	partyColor?: string;

	@IsOptional()
	@IsString()
	partySymbol?: string;

	@IsOptional()
	@IsBoolean()
	isBlankVote?: boolean;
}

export class UpdateCandidateDto {
	@IsOptional()
	@IsString()
	displayName?: string;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	@Min(1)
	ballotNumber?: number;

	@IsOptional()
	@IsString()
	slogan?: string;

	@IsOptional()
	@IsString()
	proposal?: string;

	@IsOptional()
	@IsString()
	photoUrl?: string;

	@IsOptional()
	@IsString()
	partyColor?: string;

	@IsOptional()
	@IsString()
	partySymbol?: string;
}

export class UpdateElectionScheduleDto {
	@IsOptional()
	@IsDateString()
	opensAt?: string;

	@IsOptional()
	@IsDateString()
	closesAt?: string;
}

export class CastVirtualVoteDto {
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	candidateId?: number;

	@IsOptional()
	@IsBoolean()
	isBlankVote?: boolean;
}

export class OmrBallotItemDto {
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	candidateId?: number | null;

	@IsOptional()
	@IsBoolean()
	isBlankVote?: boolean;

	@IsOptional()
	@IsBoolean()
	isNullVote?: boolean;
}

export class ImportOmrBatchDto {
	@IsOptional()
	@IsString()
	batchReference?: string;

	@IsArray()
	@ArrayMinSize(1)
	@ValidateNested({ each: true })
	@Type(() => OmrBallotItemDto)
	ballots: OmrBallotItemDto[];

	@IsOptional()
	@IsArray()
	@Type(() => Number)
	@IsInt({ each: true })
	voterIds?: number[];
}

export class AssignGovernanceRoleDto {
	@Type(() => Number)
	@IsInt()
	userId: number;

	@Type(() => Number)
	@IsInt()
	instituteId: number;

	@Type(() => Number)
	@IsInt()
	year: number;

	@Type(() => Number)
	@IsInt()
	roleCatalogId: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	courseId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	educationGradeLevelId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	areaId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	sedeId?: number;
}

export class QueryElectionsDto {
	@IsOptional()
	@Type(() => Number)
	@IsInt()
	instituteId?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	year?: number;

	@IsOptional()
	@Type(() => Number)
	@IsInt()
	courseId?: number;
}
