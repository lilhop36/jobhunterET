import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

/**
 * Record a timeline entry by hand (Phase 10). The candidate is the source of
 * truth: JobPilot never infers an employer response from outside its own data.
 */
export class RecordEventDto {
  @IsIn(['EMPLOYER_RESPONSE', 'INTERVIEW_INVITE', 'ASSESSMENT', 'OFFER', 'REJECTION', 'NOTE'])
  kind: 'EMPLOYER_RESPONSE' | 'INTERVIEW_INVITE' | 'ASSESSMENT' | 'OFFER' | 'REJECTION' | 'NOTE';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsIn(['INBOUND', 'OUTBOUND'])
  direction?: 'INBOUND' | 'OUTBOUND';

  @IsOptional()
  @IsIn(['EMAIL', 'WEB', 'PHONE', 'IN_PERSON', 'TELEGRAM', 'OTHER'])
  channel?: 'EMAIL' | 'WEB' | 'PHONE' | 'IN_PERSON' | 'TELEGRAM' | 'OTHER';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  subject?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  body?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  from?: string;

  @IsOptional()
  @IsISO8601()
  occurredAt?: string;

  /** Default true: recording an offer/rejection/etc. also moves the stage. */
  @IsOptional()
  @IsBoolean()
  advanceStage?: boolean;

  @IsOptional()
  @IsString()
  evidenceId?: string;
}

export class CreateInterviewDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  round?: number;

  @IsIn(['PHONE', 'VIDEO', 'ONSITE', 'TECHNICAL', 'HR', 'PANEL', 'OTHER'])
  kind: 'PHONE' | 'VIDEO' | 'ONSITE' | 'TECHNICAL' | 'HR' | 'PANEL' | 'OTHER';

  @IsOptional()
  @IsISO8601()
  scheduledAt?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  durationMins?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  timezone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  meetingUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  interviewer?: string;

  @IsOptional()
  @IsIn(['PROPOSED', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'RESCHEDULED', 'NO_SHOW'])
  status?: 'PROPOSED' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'RESCHEDULED' | 'NO_SHOW';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  /** Default true: recording an interview moves the stage to INTERVIEW. */
  @IsOptional()
  @IsBoolean()
  advanceStage?: boolean;
}

export class UpdateInterviewDto {
  @IsOptional()
  @IsISO8601()
  scheduledAt?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  durationMins?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  timezone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  meetingUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  interviewer?: string;

  @IsOptional()
  @IsIn(['PROPOSED', 'CONFIRMED', 'COMPLETED', 'CANCELLED', 'RESCHEDULED', 'NO_SHOW'])
  status?: 'PROPOSED' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'RESCHEDULED' | 'NO_SHOW';

  @IsOptional()
  @IsIn(['PENDING', 'PASSED', 'FAILED', 'CANCELLED'])
  outcome?: 'PENDING' | 'PASSED' | 'FAILED' | 'CANCELLED';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class CreateFollowUpDto {
  @IsOptional()
  @IsIn(['FOLLOW_UP', 'THANK_YOU', 'DEADLINE', 'NUDGE', 'OTHER'])
  kind?: 'FOLLOW_UP' | 'THANK_YOU' | 'DEADLINE' | 'NUDGE' | 'OTHER';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @IsISO8601()
  dueAt: string;
}

export class AttachEvidenceDto {
  @IsIn(['CV', 'EMAIL_SCREENSHOT', 'OFFER_LETTER', 'INTERVIEW_NOTES', 'RECEIPT', 'LINK', 'NOTE', 'OTHER'])
  kind: 'CV' | 'EMAIL_SCREENSHOT' | 'OFFER_LETTER' | 'INTERVIEW_NOTES' | 'RECEIPT' | 'LINK' | 'NOTE' | 'OTHER';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  label?: string;

  @IsOptional()
  @IsString()
  fileId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  externalUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

/**
 * Withdrawing is a send-and-confirm flow, never an internal status flip: the
 * candidate first sees the official channel (prepare), then confirms they
 * actually sent the withdrawal themselves.
 */
export class ConfirmWithdrawalDto {
  /** Explicit attestation that the candidate sent the withdrawal themselves. */
  @IsBoolean()
  sent: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reference?: string;
}