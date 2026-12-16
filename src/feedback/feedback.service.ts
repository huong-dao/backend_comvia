import {
  BadRequestException,
  HttpException,
  HttpStatus,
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
  CreateSiteFeedbackDto,
  FeedbackListQuery,
  FeedbackStatus,
  ListSiteFeedbacksQueryDto,
  ReplyFeedbackDto,
} from './dto/feedback.dto';
import { normalizeFeedbackSource } from './feedback-source.util';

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

// Mỗi phía chỉ đọc cột "đã đọc" của mình; response không lộ các cột này.
const OWNER_FEEDBACK_SELECT = {
  ...BASE_SELECT,
  ownerReadAt: true,
} satisfies Prisma.FeedbackSelect;

const SITE_FEEDBACK_SELECT = {
  ...BASE_SELECT,
  siteReadAt: true,
} satisfies Prisma.FeedbackSelect;

const ADMIN_FEEDBACK_SELECT = {
  ...BASE_SELECT,
  workspaceId: true,
  repliedById: true,
  author: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.FeedbackSelect;

type FeedbackRow = { repliedAt: Date | null };
type OwnerRow = Prisma.FeedbackGetPayload<{
  select: typeof OWNER_FEEDBACK_SELECT;
}>;
type SiteRow = Prisma.FeedbackGetPayload<{
  select: typeof SITE_FEEDBACK_SELECT;
}>;
type AdminRow = Prisma.FeedbackGetPayload<{
  select: typeof ADMIN_FEEDBACK_SELECT;
}>;
type ReadField = 'ownerReadAt' | 'siteReadAt';

// Mọi chỗ ghi `repliedAt` đều xoá cả hai cột đã đọc và việc đánh dấu đã đọc có
// điều kiện theo `repliedAt`, nên điều kiện này tương đương với
// "repliedAt != null && (readAt == null || readAt < repliedAt)".
const UNREAD_WHERE: Record<ReadField, Prisma.FeedbackWhereInput> = {
  ownerReadAt: { repliedAt: { not: null }, ownerReadAt: null },
  siteReadAt: { repliedAt: { not: null }, siteReadAt: null },
};

/** Tối đa số góp ý website tạo được mỗi phút cho một workspace (BR-FEEDBACK-05). */
const SITE_CREATE_LIMIT_PER_MINUTE = 10;

function withStatus<T extends FeedbackRow>(row: T) {
  const status: FeedbackStatus = row.repliedAt ? 'REPLIED' : 'PENDING';
  return { ...row, status };
}

function isUnread(repliedAt: Date | null, readAt: Date | null) {
  return repliedAt !== null && (readAt === null || readAt < repliedAt);
}

/** Item cho Owner: thêm `isUnread`, ẩn `ownerReadAt`. */
function toOwnerView(row: OwnerRow) {
  const { ownerReadAt, ...rest } = row;
  return {
    ...withStatus(rest),
    isUnread: isUnread(row.repliedAt, ownerReadAt),
  };
}

/** Item cho website (Public API): thêm `isUnread`, ẩn `siteReadAt`. */
function toSiteView(row: SiteRow) {
  const { siteReadAt, ...rest } = row;
  return {
    ...withStatus(rest),
    isUnread: isUnread(row.repliedAt, siteReadAt),
  };
}

/** Góp ý (BR-FEEDBACK-*): gửi một lần (Owner hoặc website), ADMIN trả lời. */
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

  async listMine(userId: string, query: FeedbackListQuery) {
    return this.list(
      { authorId: userId },
      query,
      OWNER_FEEDBACK_SELECT,
      'ownerReadAt',
      false,
      (row: OwnerRow) => toOwnerView(row),
    );
  }

  /** Số góp ý đã được trả lời mà Owner chưa mở xem (badge menu Góp ý). */
  async countUnread(userId: string) {
    const count = await this.prismaService.feedback.count({
      where: { authorId: userId, ...UNREAD_WHERE.ownerReadAt },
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

    const { repliedAt, ownerReadAt } = feedback;
    if (repliedAt === null || !isUnread(repliedAt, ownerReadAt)) {
      return toOwnerView(feedback);
    }
    const readAt = await this.markRead(feedbackId, repliedAt, 'ownerReadAt');
    return toOwnerView(
      readAt ? { ...feedback, ownerReadAt: readAt } : feedback,
    );
  }

  // ---- Website bên thứ ba (Public API, x-api-key) ---------------------------

  /**
   * Góp ý của website thuộc danh mục FIRMOPS, `authorId` là Owner của
   * workspace gắn với API key. Giới hạn tốc độ theo workspace.
   */
  async createFromSite(workspaceId: string, dto: CreateSiteFeedbackDto) {
    const workspace = await this.getActiveWorkspace(workspaceId);
    const source = normalizeFeedbackSource(dto.source);

    const recent = await this.prismaService.feedback.count({
      where: {
        workspaceId,
        createdAt: { gte: new Date(Date.now() - 60_000) },
      },
    });
    if (recent >= SITE_CREATE_LIMIT_PER_MINUTE) {
      throw new HttpException(
        'Too many feedbacks, please retry in a minute',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const feedback = await this.prismaService.feedback.create({
      data: {
        category: FeedbackCategory.FIRMOPS,
        title: dto.title.trim(),
        content: dto.content.trim(),
        source,
        authorId: workspace.ownerUserId,
        workspaceId,
      },
      select: SITE_FEEDBACK_SELECT,
    });
    await this.audit(
      workspace.ownerUserId,
      AUDIT_ACTIONS.FEEDBACK_CREATED,
      feedback.id,
      { category: FeedbackCategory.FIRMOPS, channel: 'public_api', source },
      workspaceId,
    );
    return toSiteView(feedback);
  }

  async listForSite(workspaceId: string, query: ListSiteFeedbacksQueryDto) {
    await this.getActiveWorkspace(workspaceId);
    return this.list(
      this.siteScope(workspaceId, query.source),
      query,
      SITE_FEEDBACK_SELECT,
      'siteReadAt',
      false,
      (row: SiteRow) => toSiteView(row),
    );
  }

  /** Số góp ý của `source` đã có trả lời mà website chưa mở xem (badge). */
  async countUnreadForSite(workspaceId: string, source: string) {
    await this.getActiveWorkspace(workspaceId);
    const count = await this.prismaService.feedback.count({
      where: {
        ...this.siteScope(workspaceId, source),
        ...UNREAD_WHERE.siteReadAt,
      },
    });
    return { count };
  }

  /** Mở chi tiết = đánh dấu đã đọc (phía website) nếu có trả lời chưa đọc. */
  async getForSite(workspaceId: string, source: string, feedbackId: string) {
    await this.getActiveWorkspace(workspaceId);
    const feedback = await this.prismaService.feedback.findFirst({
      where: { id: feedbackId, ...this.siteScope(workspaceId, source) },
      select: SITE_FEEDBACK_SELECT,
    });
    if (!feedback) throw new NotFoundException('Feedback not found');

    const { repliedAt, siteReadAt } = feedback;
    if (repliedAt === null || !isUnread(repliedAt, siteReadAt)) {
      return toSiteView(feedback);
    }
    const readAt = await this.markRead(feedbackId, repliedAt, 'siteReadAt');
    return toSiteView(readAt ? { ...feedback, siteReadAt: readAt } : feedback);
  }

  // ---- Admin ---------------------------------------------------------------

  async listForAdmin(query: FeedbackListQuery) {
    return this.list(
      {},
      query,
      ADMIN_FEEDBACK_SELECT,
      null,
      true,
      (row: AdminRow) => withStatus(row),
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
        // Sửa trả lời = Owner và website đều phải được báo chưa đọc lại.
        ownerReadAt: null,
        siteReadAt: null,
      },
      select: ADMIN_FEEDBACK_SELECT,
    });
    await this.audit(adminUserId, AUDIT_ACTIONS.FEEDBACK_REPLIED, feedbackId, {
      edited: existing.repliedAt !== null,
    });
    return withStatus(feedback);
  }

  // ---- Nội bộ --------------------------------------------------------------

  /** Phạm vi góp ý website xem được: cùng workspace của key, FIRMOPS, đúng source. */
  private siteScope(
    workspaceId: string,
    rawSource: string,
  ): Prisma.FeedbackWhereInput {
    return {
      workspaceId,
      category: FeedbackCategory.FIRMOPS,
      source: normalizeFeedbackSource(rawSource),
    };
  }

  /**
   * Ghi đã đọc có điều kiện theo `repliedAt` đã đọc: nếu Admin vừa sửa trả lời
   * (repliedAt đổi) thì không ghi, bản mới vẫn là chưa đọc. Trả null nếu không ghi.
   */
  private async markRead(
    feedbackId: string,
    repliedAt: Date,
    field: ReadField,
  ): Promise<Date | null> {
    const readAt = new Date();
    const { count } = await this.prismaService.feedback.updateMany({
      where: { id: feedbackId, repliedAt },
      data:
        field === 'ownerReadAt'
          ? { ownerReadAt: readAt }
          : { siteReadAt: readAt },
    });
    return count > 0 ? readAt : null;
  }

  // Giống các endpoint /public/* khác: workspace không ACTIVE bị từ chối (400).
  private async getActiveWorkspace(workspaceId: string) {
    const workspace = await this.prismaService.workspace.findUnique({
      where: { id: workspaceId },
      select: { status: true, ownerUserId: true },
    });
    if (!workspace || workspace.status !== 'ACTIVE') {
      throw new BadRequestException('Workspace is not active');
    }
    return workspace;
  }

  private async list<Row, Out>(
    scope: Prisma.FeedbackWhereInput,
    query: FeedbackListQuery,
    select: Prisma.FeedbackSelect,
    readField: ReadField | null,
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
      ...(query.unread && readField ? { AND: [UNREAD_WHERE[readField]] } : {}),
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
   * client không giả mạo được. FIRMOPS: nguồn là website (chuẩn hoá về tên miền).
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
      return normalizeFeedbackSource(website);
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
