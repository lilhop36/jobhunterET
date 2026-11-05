import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { TrackingService } from './tracking.service';
import {
  AttachEvidenceDto,
  ConfirmWithdrawalDto,
  CreateFollowUpDto,
  CreateInterviewDto,
  RecordEventDto,
  UpdateInterviewDto,
} from './dto/tracking.dto';

/**
 * Candidate-controlled application tracking.
 *
 * Every route is scoped to the authenticated candidate. There is deliberately no
 * route that records an employer response on the candidate's behalf: the only
 * way an employer event enters the timeline is that the candidate recorded it.
 */
@UseGuards(JwtAuthGuard)
@Controller('tracking')
export class TrackingController {
  constructor(private readonly tracking: TrackingService) {}

  /** Dashboard + analytics across the caller's applications. */
  @Get()
  overview(@CurrentUser() user: AuthUser) {
    return this.tracking.overview(user.id);
  }

  /** Imported proposals awaiting review (empty until a future integration). */
  @Get('unconfirmed')
  unconfirmed(@CurrentUser() user: AuthUser) {
    return this.tracking.listUnconfirmed(user.id);
  }

  /**
   * Paginated follow-ups across every application (MCP Phase 11.4).
   *
   * Declared before `@Get(':jobId')` so the static segment is never captured by
   * the dynamic one. Unlike the overview's 24-hour window, this returns every
   * matching follow-up, including overdue and future-due items.
   */
  @Get('follow-ups')
  listFollowUps(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.tracking.listFollowUps(user.id, { status, limit, cursor });
  }

  /** The full tracking view for one vacancy. */
  @Get(':jobId')
  view(@CurrentUser() user: AuthUser, @Param('jobId') jobId: string) {
    return this.tracking.view(user.id, jobId);
  }

  /** Record an employer response, assessment, offer, rejection, or note. */
  @Post(':jobId/events')
  record(
    @CurrentUser() user: AuthUser,
    @Param('jobId') jobId: string,
    @Body() dto: RecordEventDto,
  ) {
    return this.tracking.recordEvent(user.id, jobId, dto);
  }

  /** Confirm an imported proposal, promoting it from UNCONFIRMED. */
  @Post('events/:id/confirm')
  confirm(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tracking.confirmEvent(user.id, id);
  }

  // ── interviews ──

  @Post(':jobId/interviews')
  addInterview(
    @CurrentUser() user: AuthUser,
    @Param('jobId') jobId: string,
    @Body() dto: CreateInterviewDto,
  ) {
    return this.tracking.addInterview(user.id, jobId, dto);
  }

  @Patch('interviews/:id')
  updateInterview(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateInterviewDto,
  ) {
    return this.tracking.updateInterview(user.id, id, dto);
  }

  @Delete('interviews/:id')
  removeInterview(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tracking.removeInterview(user.id, id);
  }

  // ── follow-ups ──

  @Post(':jobId/follow-ups')
  addFollowUp(
    @CurrentUser() user: AuthUser,
    @Param('jobId') jobId: string,
    @Body() dto: CreateFollowUpDto,
  ) {
    return this.tracking.addFollowUp(user.id, jobId, dto);
  }

  @Post('follow-ups/:id/complete')
  completeFollowUp(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tracking.completeFollowUp(user.id, id);
  }

  @Post('follow-ups/:id/cancel')
  cancelFollowUp(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tracking.cancelFollowUp(user.id, id);
  }

  // ── evidence ──

  @Post(':jobId/evidence')
  attachEvidence(
    @CurrentUser() user: AuthUser,
    @Param('jobId') jobId: string,
    @Body() dto: AttachEvidenceDto,
  ) {
    return this.tracking.attachEvidence(user.id, jobId, dto);
  }

  @Delete('evidence/:id')
  removeEvidence(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tracking.removeEvidence(user.id, id);
  }

  // ── withdrawal (prepare → send yourself → confirm) ──

  @Post(':jobId/withdrawal/prepare')
  prepareWithdrawal(@CurrentUser() user: AuthUser, @Param('jobId') jobId: string) {
    return this.tracking.prepareWithdrawal(user.id, jobId);
  }

  @Post(':jobId/withdrawal/confirm')
  confirmWithdrawal(
    @CurrentUser() user: AuthUser,
    @Param('jobId') jobId: string,
    @Body() dto: ConfirmWithdrawalDto,
  ) {
    return this.tracking.confirmWithdrawal(user.id, jobId, dto);
  }
}