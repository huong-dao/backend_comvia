import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { MemberRole, UserRole } from '@prisma/client';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { WorkspaceRoles } from '../common/decorators/workspace-roles.decorator';
import { ApiKeyGuard } from '../common/guards/api-key.guard';
import { WorkspaceHeaderGuard } from '../common/guards/workspace-header.guard';
import { WorkspaceRolesGuard } from '../common/guards/workspace-roles.guard';
import {
  CreateFeedbackDto,
  CreateSiteFeedbackDto,
  ListAdminFeedbacksQueryDto,
  ListMyFeedbacksQueryDto,
  ListSiteFeedbacksQueryDto,
  ReplyFeedbackDto,
  SiteSourceQueryDto,
} from './dto/feedback.dto';
import { FeedbackService } from './feedback.service';

type OwnerRequest = {
  user: { id: string };
  workspace: { id: string };
};
type AdminRequest = { user: { id: string } };
type PublicRequest = { workspaceId: string };

/** Menu Góp ý của Owner (header `x-workspace-id`, chỉ OWNER; STAFF/ADMIN bị chặn). */
@Controller('feedbacks')
@Roles(UserRole.USER)
@UseGuards(WorkspaceHeaderGuard, WorkspaceRolesGuard)
@WorkspaceRoles(MemberRole.OWNER)
export class FeedbackController {
  constructor(private readonly service: FeedbackService) {}

  @Post()
  create(@Request() req: OwnerRequest, @Body() dto: CreateFeedbackDto) {
    return this.service.create(req.user.id, req.workspace.id, dto);
  }

  @Get()
  list(@Request() req: OwnerRequest, @Query() query: ListMyFeedbacksQueryDto) {
    return this.service.listMine(req.user.id, query);
  }

  // Khai báo trước ':feedbackId' để "unread-count" không bị coi là id.
  @Get('unread-count')
  unreadCount(@Request() req: OwnerRequest) {
    return this.service.countUnread(req.user.id);
  }

  /** Mở chi tiết cũng đánh dấu đã đọc (nếu có trả lời chưa đọc). */
  @Get(':feedbackId')
  get(@Request() req: OwnerRequest, @Param('feedbackId') feedbackId: string) {
    return this.service.getMine(req.user.id, feedbackId);
  }
}

/** Menu Góp ý của Admin: xem mọi góp ý và nhập câu trả lời. */
@Controller('admin/feedbacks')
@Roles(UserRole.ADMIN)
export class AdminFeedbackController {
  constructor(private readonly service: FeedbackService) {}

  @Get()
  list(@Query() query: ListAdminFeedbacksQueryDto) {
    return this.service.listForAdmin(query);
  }

  @Get(':feedbackId')
  get(@Param('feedbackId') feedbackId: string) {
    return this.service.getForAdmin(feedbackId);
  }

  @Put(':feedbackId/reply')
  reply(
    @Request() req: AdminRequest,
    @Param('feedbackId') feedbackId: string,
    @Body() dto: ReplyFeedbackDto,
  ) {
    return this.service.reply(req.user.id, feedbackId, dto);
  }
}

/**
 * Public API cho website bên thứ ba (header `x-api-key`; nên gọi từ server của
 * website, không đặt key trong JS trình duyệt). Dữ liệu giới hạn theo workspace
 * của key và `source` (tên miền) — BR-FEEDBACK-05.
 */
@Controller('public/feedbacks')
export class PublicFeedbackController {
  constructor(private readonly service: FeedbackService) {}

  @Public()
  @UseGuards(ApiKeyGuard)
  @Post()
  create(@Request() req: PublicRequest, @Body() dto: CreateSiteFeedbackDto) {
    return this.service.createFromSite(req.workspaceId, dto);
  }

  @Public()
  @UseGuards(ApiKeyGuard)
  @Get()
  list(
    @Request() req: PublicRequest,
    @Query() query: ListSiteFeedbacksQueryDto,
  ) {
    return this.service.listForSite(req.workspaceId, query);
  }

  // Khai báo trước ':feedbackId' để "unread-count" không bị coi là id.
  @Public()
  @UseGuards(ApiKeyGuard)
  @Get('unread-count')
  unreadCount(
    @Request() req: PublicRequest,
    @Query() query: SiteSourceQueryDto,
  ) {
    return this.service.countUnreadForSite(req.workspaceId, query.source);
  }

  @Public()
  @UseGuards(ApiKeyGuard)
  @Get(':feedbackId')
  get(
    @Request() req: PublicRequest,
    @Param('feedbackId') feedbackId: string,
    @Query() query: SiteSourceQueryDto,
  ) {
    return this.service.getForSite(req.workspaceId, query.source, feedbackId);
  }
}
