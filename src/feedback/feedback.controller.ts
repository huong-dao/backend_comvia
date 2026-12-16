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
import { Roles } from '../common/decorators/roles.decorator';
import { WorkspaceRoles } from '../common/decorators/workspace-roles.decorator';
import { WorkspaceHeaderGuard } from '../common/guards/workspace-header.guard';
import { WorkspaceRolesGuard } from '../common/guards/workspace-roles.guard';
import {
  CreateFeedbackDto,
  ListAdminFeedbacksQueryDto,
  ListMyFeedbacksQueryDto,
  ReplyFeedbackDto,
} from './dto/feedback.dto';
import { FeedbackService } from './feedback.service';

type OwnerRequest = {
  user: { id: string };
  workspace: { id: string };
};
type AdminRequest = { user: { id: string } };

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
