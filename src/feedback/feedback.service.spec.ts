import { BadRequestException, NotFoundException } from '@nestjs/common';
import { FeedbackService } from './feedback.service';

type FindArgs = {
  where: Record<string, unknown>;
  skip?: number;
  orderBy?: unknown;
};
type WriteArgs = { data: Record<string, unknown> };

function firstArg<T>(fn: jest.Mock): T {
  return (fn.mock.calls as unknown[][])[0][0] as T;
}

function build() {
  const prisma = {
    feedback: {
      create: jest.fn().mockImplementation(({ data }: WriteArgs) => ({
        id: 'fb-1',
        ...data,
        reply: null,
        repliedAt: null,
      })),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn().mockImplementation(({ data }: WriteArgs) => ({
        id: 'fb-1',
        ...data,
      })),
    },
    workspace: {
      findUnique: jest.fn().mockResolvedValue({ name: 'Acme' }),
    },
    user: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ fullName: 'Nguyen A', email: 'a@x.vn' }),
    },
  };
  const audit = { write: jest.fn().mockResolvedValue(undefined) };
  const service = new FeedbackService(prisma as never, audit as never);
  return { service, prisma, audit };
}

describe('FeedbackService owner side', () => {
  it('creates a COMVIA feedback with server-built source, PENDING status', async () => {
    const { service, prisma, audit } = build();
    const res = await service.create('u1', 'ws1', {
      title: ' Tiêu đề ',
      content: ' Nội dung ',
      website: 'ignored.vn',
    });
    expect(prisma.feedback.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          category: 'COMVIA',
          title: 'Tiêu đề',
          content: 'Nội dung',
          source: 'Workspace Acme · Owner Nguyen A (a@x.vn)',
          authorId: 'u1',
          workspaceId: 'ws1',
        },
      }),
    );
    expect(res.status).toBe('PENDING');
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'feedback.created',
        workspaceId: 'ws1',
      }),
    );
  });

  it('uses the website as source for FIRMOPS and requires it', async () => {
    const { service, prisma } = build();
    await expect(
      service.create('u1', 'ws1', {
        category: 'FIRMOPS',
        title: 't',
        content: 'c',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await service.create('u1', 'ws1', {
      category: 'FIRMOPS',
      title: 't',
      content: 'c',
      website: ' https://firm.vn ',
    });
    expect(firstArg<WriteArgs>(prisma.feedback.create).data.source).toBe(
      'https://firm.vn',
    );
  });

  it('lists only the caller feedbacks, with status filter and paging', async () => {
    const { service, prisma } = build();
    prisma.feedback.count.mockResolvedValue(45);
    prisma.feedback.findMany.mockResolvedValue([
      { id: 'a', repliedAt: new Date() },
      { id: 'b', repliedAt: null },
    ]);
    const res = await service.listMine('u1', {
      page: 2,
      limit: 20,
      status: 'PENDING',
      keyword: 'abc',
    });
    const args = firstArg<FindArgs>(prisma.feedback.findMany);
    expect(args.where.authorId).toBe('u1');
    expect(args.where.repliedAt).toBeNull();
    expect(args.where.OR).toHaveLength(2); // owner không tìm theo source
    expect(args.skip).toBe(20);
    expect(res.meta).toEqual({ page: 2, limit: 20, total: 45, totalPages: 3 });
    expect(res.data.map((d) => d.status)).toEqual(['REPLIED', 'PENDING']);
  });

  it('getMine hides feedback of other users as 404', async () => {
    const { service, prisma } = build();
    prisma.feedback.findFirst.mockResolvedValue(null);
    await expect(service.getMine('u1', 'fb-x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.feedback.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'fb-x', authorId: 'u1' } }),
    );
  });
});

describe('FeedbackService admin side', () => {
  it('lists across all users with category/REPLIED filter and searches source', async () => {
    const { service, prisma } = build();
    await service.listForAdmin({
      category: 'FIRMOPS',
      status: 'REPLIED',
      keyword: 'firm',
    });
    const args = firstArg<FindArgs>(prisma.feedback.findMany);
    expect(args.where.authorId).toBeUndefined();
    expect(args.where.category).toBe('FIRMOPS');
    expect(args.where.repliedAt).toEqual({ not: null });
    expect(args.where.OR).toHaveLength(3);
    expect(args.orderBy).toEqual({ createdAt: 'desc' });
  });

  it('replies without touching the original content and audits', async () => {
    const { service, prisma, audit } = build();
    prisma.feedback.findUnique.mockResolvedValue({
      id: 'fb-1',
      repliedAt: null,
    });
    const res = await service.reply('admin1', 'fb-1', { reply: ' Cảm ơn ' });
    const { data } = firstArg<WriteArgs>(prisma.feedback.update);
    expect(Object.keys(data).sort()).toEqual([
      'repliedAt',
      'repliedById',
      'reply',
    ]);
    expect(data.reply).toBe('Cảm ơn');
    expect(data.repliedById).toBe('admin1');
    expect(res.status).toBe('REPLIED');
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'feedback.replied',
        metadataJson: { edited: false },
      }),
    );
  });

  it('flags a second reply as an edit; unknown id is 404', async () => {
    const { service, prisma, audit } = build();
    prisma.feedback.findUnique.mockResolvedValue({
      id: 'fb-1',
      repliedAt: new Date(),
    });
    await service.reply('admin1', 'fb-1', { reply: 'v2' });
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ metadataJson: { edited: true } }),
    );

    prisma.feedback.findUnique.mockResolvedValue(null);
    await expect(
      service.reply('admin1', 'nope', { reply: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.getForAdmin('nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
