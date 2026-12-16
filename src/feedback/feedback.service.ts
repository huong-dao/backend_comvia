import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FeedbackCategory, Prisma } from '@prisma/client';
import {
  AUDIT_ACTIONS,
  AUDIT_RESOURCE_TYPES,
} from '../audit-log/audit-log.constants';
import { AuditLogService } from '../audit-log/audit-log.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateFeedbackDto,
  FeedbackStatus,
  ListAdminFeedbacksQueryDto,
  ListMyFeedbacksQueryDto,
  ReplyFeedbackDto,
} from './dto/feedback.dto';

const BASE_SELECT = {
  id: true,
  category: true,
  title: true,
  content: true,
  source: true,
  reply: true,
  repliedAt: true,
  createdAt: true,
} satisfies Prisma.FeedbackSelect;

// Chỉ phía Owner đọc `ownerReadAt`; response Admin không lộ trường này.
const OWNER_FEEDBACK_SELECT = {
  ...BASE_SELECT,
  ownerReadAt: true,
} satisfies Prisma.FeedbackSelect;

const ADMIN_FEEDBACK_SELECT = {
  ...BASE_SELECT,
  workspaceId: true,
  repliedById: true,
  author: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.FeedbackSelect;

type FeedbackRow = { repliedAt: Date | null };
type OwnerFeedbackRow = FeedbackRow & { ownerReadAt: Date | null };
type OwnerRow = Prisma.FeedbackGetPayload<{
  select: typeof OWNER_FEEDBACK_SELECT;
}>;
type AdminRow = Prisma.FeedbackGetPayload<{
  select: typeof ADMIN_FEEDBACK_SELECT;
}>;

// Mọi chỗ ghi `repliedAt` đều xoá `ownerReadAt` và việc đánh dấu đã đọc có
// điều kiện theo `repliedAt`, nên điều kiện này tương đương với
// "repliedAt != null && (ownerReadAt == null || ownerReadAt < repliedAt)".
const UNREAD_WHERE: Prisma.FeedbackWhereInput = {
  repliedAt: { not: null },
  ownerReadAt: null,
};

function withStatus<T extends FeedbackRow>(row: T) {
  const status: FeedbackStatus = row.repliedAt ? 'REPLIED' : 'PENDING';
  return { ...row, status };
}

function isUnread(row: OwnerFeedbackRow) {
  return (
    row.repliedAt !== null &&
    (row.ownerReadAt === null || row.ownerReadAt < row.repliedAt)
  );
}

/** Item cho Owner: thêm `isUnread`, ẩn `ownerReadAt`. */
function toOwnerView<T extends OwnerFeedbackRow>(row: T) {
  const { ownerReadAt, ...rest } = row;
  return {
    ...withStatus(rest),
    isUnread: isUnread({ repliedAt: row.repliedAt, ownerReadAt }),
  };
}

/** Góp ý (BR-FEEDBACK-*): Owner gửi một lần, ADMIN trả lời. */
@Injectable()
export class FeedbackService {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly auditLogService: AuditLogService,
  ) {}

  // ---- Owner ---------------------------------------------------------------

  async create(userId: string, workspaceId: string, dto: CreateFeedbackDto) {
    const category = dto.category ?? FeedbackCategory.COMVIA;
    const source = await this.buildSource(userId, workspaceId, category, dto);

    const feedback = await this.prismaService.feedback.create({
      data: {
        category,
        title: dto.title.trim(),
        content: dto.content.trim(),
        source,
        authorId: userId,
        workspaceId,
      },
      select: OWNER_FEEDBACK_SELECT,
    });
    await this.audit(
      userId,
      AUDIT_ACTIONS.FEEDBACK_CREATED,
      feedback.id,
      { category },
      workspaceId,
    );
    return toOwnerView(feedback);
  }

  async listMine(userId: string, query: ListMyFeedbacksQueryDto) {
    return this.list(
      { authorId: userId },
      query,
      OWNER_FEEDBACK_SELECT,
      false,
      (row: OwnerRow) => toOwnerView(row),
    );
  }

  /** Số góp ý đã được trả lời mà Owner chưa mở xem (badge menu Góp ý). */
  async countUnread(userId: string) {
    const count = await this.prismaService.feedback.count({
      where: { authorId: userId, ...UNREAD_WHERE },
    });
    return { count };
  }

  /** Mở chi tiết = đánh dấu đã đọc nếu đang có câu trả lời chưa đọc. */
  async getMine(userId: string, feedbackId: string) {
    const feedback = await this.prismaService.feedback.findFirst({
      where: { id: feedbackId, authorId: userId },
      select: OWNER_FEEDBACK_SELECT,
    });
    if (!feedback) throw new NotFoundException('Feedback not found');
    if (!isUnread(feedback)) return toOwnerView(feedback);

    // Điều kiện theo repliedAt đã đọc: nếu Admin vừa sửa trả lời (repliedAt
    // đổi) thì không ghi đã đọc, Owner vẫn thấy bản mới là chưa đọc.
    const readAt = new Date();
    const { count } = await this.prismaService.feedback.updateMany({
      where: { id: feedbackId, repliedAt: feedback.repliedAt },
      data: { ownerReadAt: readAt },
    });
    return toOwnerView(
      count > 0 ? { ...feedback, ownerReadAt: readAt } : feedback,
    );
  }

  // ---- Admin ---------------------------------------------------------------

  async listForAdmin(query: ListAdminFeedbacksQueryDto) {
    return this.list({}, query, ADMIN_FEEDBACK_SELECT, true, (row: AdminRow) =>
      withStatus(row),
    );
  }

  async getForAdmin(feedbackId: string) {
    const feedback = await this.prismaService.feedback.findUnique({
      where: { id: feedbackId },
      select: ADMIN_FEEDBACK_SELECT,
    });
    if (!feedback) throw new NotFoundException('Feedback not found');
    return withStatus(feedback);
  }

  /** Ghi (hoặc sửa) câu trả lời; nội dung góp ý gốc không bao giờ đổi. */
  async reply(adminUserId: string, feedbackId: string, dto: ReplyFeedbackDto) {
    const existing = await this.prismaService.feedback.findUnique({
      where: { id: feedbackId },
      select: { id: true, repliedAt: true },
    });
    if (!existing) throw new NotFoundException('Feedback not found');

    const feedback = await this.prismaService.feedback.update({
      where: { id: feedbackId },
      data: {
        reply: dto.reply.trim(),
        repliedAt: new Date(),
        repliedById: adminUserId,
        // Sửa trả lời = Owner phải được báo chưa đọc lại.
        ownerReadAt: null,
      },
      select: ADMIN_FEEDBACK_SELECT,
    });
    await this.audit(adminUserId, AUDIT_ACTIONS.FEEDBACK_REPLIED, feedbackId, {
      edited: existing.repliedAt !== null,
    });
    return withStatus(feedback);
  }

  // ---- Nội bộ --------------------------------------------------------------

  private async list<Row, Out>(
    scope: Prisma.FeedbackWhereInput,
    query: ListMyFeedbacksQueryDto,
    select: Prisma.FeedbackSelect,
    adminView: boolean,
    mapRow: (row: Row) => Out,
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const keyword = query.keyword?.trim();
    const where: Prisma.FeedbackWhereInput = {
      ...scope,
      ...(query.category ? { category: query.category } : {}),
      ...(query.status
        ? { repliedAt: query.status === 'REPLIED' ? { not: null } : null }
        : {}),
      ...(query.unread ? { AND: [UNREAD_WHERE] } : {}),
      ...(keyword
        ? {
            OR: [
              { title: { contains: keyword, mode: 'insensitive' } },
              { content: { contains: keyword, mode: 'insensitive' } },
              ...(adminView
                ? [{ source: { contains: keyword, mode: 'insensitive' } }]
                : []),
            ] as Prisma.FeedbackWhereInput[],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prismaService.feedback.findMany({
        where,
        select,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prismaService.feedback.count({ where }),
    ]);
    return {
      data: (rows as unknown as Row[]).map(mapRow),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * COMVIA: nguồn tự dựng "Workspace <tên> · Owner <họ tên> (<email>)" để
   * client không giả mạo được. FIRMOPS: nguồn là website client gửi lên.
   */
  private async buildSource(
    userId: string,
    workspaceId: string,
    category: FeedbackCategory,
    dto: CreateFeedbackDto,
  ) {
    if (category === FeedbackCategory.FIRMOPS) {
      const website = dto.website?.trim();
      if (!website) {
        throw new BadRequestException(
          'website is required for FIRMOPS feedback',
        );
      }
      return website;
    }
    const [workspace, user] = await Promise.all([
      this.prismaService.workspace.findUnique({
        where: { id: workspaceId },
        select: { name: true },
      }),
      this.prismaService.user.findUnique({
        where: { id: userId },
        select: { fullName: true, email: true },
      }),
    ]);
    const owner = user?.fullName
      ? `${user.fullName} (${user.email})`
      : (user?.email ?? userId);
    return `Workspace ${workspace?.name ?? workspaceId} · Owner ${owner}`;
  }

  private async audit(
    actorUserId: string,
    action: string,
    feedbackId: string,
    metadataJson: Prisma.InputJsonValue,
    workspaceId?: string,
  ) {
    await this.auditLogService.write({
      actorUserId,
      workspaceId,
      action,
      resourceType: AUDIT_RESOURCE_TYPES.FEEDBACK,
      resourceId: feedbackId,
      metadataJson,
    });
  }
}
