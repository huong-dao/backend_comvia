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
        ownerReadAt: null,
      })),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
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
    expect(res.isUnread).toBe(false);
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
      'ownerReadAt',
      'repliedAt',
      'repliedById',
      'reply',
    ]);
    expect(data.reply).toBe('Cảm ơn');
    expect(data.repliedById).toBe('admin1');
    expect(data.ownerReadAt).toBeNull(); // sửa/ghi trả lời → Owner chưa đọc lại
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

describe('FeedbackService unread tracking (BR-FEEDBACK-04)', () => {
  const replied = new Date('2026-12-01T10:00:00Z');
  const row = (over: Record<string, unknown> = {}) => ({
    id: 'fb-1',
    repliedAt: replied,
    ownerReadAt: null,
    ...over,
  });

  it('counts only own replied-and-unread feedbacks', async () => {
    const { service, prisma } = build();
    prisma.feedback.count.mockResolvedValue(3);
    await expect(service.countUnread('u1')).resolves.toEqual({ count: 3 });
    expect(prisma.feedback.count).toHaveBeenCalledWith({
      where: { authorId: 'u1', repliedAt: { not: null }, ownerReadAt: null },
    });
  });

  it('marks read on open when replied and unread, returns isUnread=false', async () => {
    const { service, prisma } = build();
    prisma.feedback.findFirst.mockResolvedValue(row());
    const res = await service.getMine('u1', 'fb-1');
    const args = firstArg<{ where: Record<string, unknown>; data: object }>(
      prisma.feedback.updateMany,
    );
    expect(args.where).toEqual({ id: 'fb-1', repliedAt: replied });
    expect(args.data).toEqual({ ownerReadAt: expect.any(Date) as Date });
    expect(res.isUnread).toBe(false);
    expect('ownerReadAt' in res).toBe(false);
  });

  it('does not write when pending or already read', async () => {
    const { service, prisma } = build();
    prisma.feedback.findFirst.mockResolvedValueOnce(row({ repliedAt: null }));
    expect((await service.getMine('u1', 'fb-1')).isUnread).toBe(false);

    prisma.feedback.findFirst.mockResolvedValueOnce(
      row({ ownerReadAt: new Date('2026-12-02T11:00:00Z') }),
    );
    expect((await service.getMine('u1', 'fb-1')).isUnread).toBe(false);
    expect(prisma.feedback.updateMany).not.toHaveBeenCalled();
  });

  it('treats a read older than the latest reply as unread again', async () => {
    const { service, prisma } = build();
    prisma.feedback.findFirst.mockResolvedValue(
      row({ ownerReadAt: new Date('2026-12-01T09:00:00Z') }),
    );
    await service.getMine('u1', 'fb-1');
    expect(prisma.feedback.updateMany).toHaveBeenCalledTimes(1);
  });

  it('stays unread when admin edited the reply during the open (race)', async () => {
    const { service, prisma } = build();
    prisma.feedback.findFirst.mockResolvedValue(row());
    prisma.feedback.updateMany.mockResolvedValue({ count: 0 });
    expect((await service.getMine('u1', 'fb-1')).isUnread).toBe(true);
  });

  it('lists with isUnread flag and supports unread=true filter', async () => {
    const { service, prisma } = build();
    prisma.feedback.findMany.mockResolvedValue([
      row({ id: 'a' }),
      row({ id: 'b', ownerReadAt: new Date('2026-12-02T11:00:00Z') }),
      row({ id: 'c', repliedAt: null }),
    ]);
    const res = await service.listMine('u1', { unread: true });
    const args = firstArg<FindArgs>(prisma.feedback.findMany);
    expect(args.where.AND).toEqual([
      { repliedAt: { not: null }, ownerReadAt: null },
    ]);
    expect(res.data.map((d) => d.isUnread)).toEqual([true, false, false]);
  });

  it('admin views neither expose nor set ownerReadAt', async () => {
    const { service, prisma } = build();
    prisma.feedback.findUnique.mockResolvedValue(row());
    const detail = await service.getForAdmin('fb-1');
    expect('isUnread' in detail).toBe(false);
    expect(prisma.feedback.updateMany).not.toHaveBeenCalled();
    expect(prisma.feedback.update).not.toHaveBeenCalled();
    const select = firstArg<{ select: Record<string, unknown> }>(
      prisma.feedback.findUnique,
    ).select;
    expect(select.ownerReadAt).toBeUndefined();
  });
});
