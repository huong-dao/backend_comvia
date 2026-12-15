import { SubscriptionState } from './dto/list-workspace-subscriptions-query.dto';

export type SubscriptionPeriodInput = {
  startsAt: Date;
  endsAt: Date;
  plan: { name: string };
};

export type WorkspaceSubscriptionSummary = {
  state: Exclude<SubscriptionState, 'CANCELLED'>;
  startsAt: Date;
  endsAt: Date;
  planName: string;
};

/**
 * Chọn MỘT kỳ đại diện của workspace để hiển thị ở danh sách admin.
 * Cùng quy tắc với SubscriptionAccessService.getStatus() để màn admin không
 * lệch với việc chặn/cho gửi tin:
 *  1. Có kỳ đang hiệu lực -> ACTIVE; endsAt là ngày hết hạn cuối cùng sau khi
 *     nối các kỳ mua cộng dồn liền kề.
 *  2. Không có, nhưng có kỳ sắp tới -> UPCOMING (kỳ bắt đầu sớm nhất).
 *  3. Không có, nhưng từng có kỳ đã hết -> EXPIRED (kỳ hết hạn gần nhất).
 *  4. Chưa từng có kỳ nào -> null.
 * Chỉ truyền vào các kỳ `status = ACTIVE` (kỳ CANCELLED bị bỏ qua).
 */
export function summarizeWorkspaceSubscription(
  periods: SubscriptionPeriodInput[],
  now: Date,
): WorkspaceSubscriptionSummary | null {
  const sorted = [...periods].sort(
    (a, b) => a.startsAt.getTime() - b.startsAt.getTime(),
  );

  const current = sorted
    .filter((p) => p.startsAt <= now && p.endsAt > now)
    .sort((a, b) => b.endsAt.getTime() - a.endsAt.getTime())[0];

  if (current) {
    let chainEnd = current.endsAt;
    for (const period of sorted) {
      if (period.startsAt <= chainEnd && period.endsAt > chainEnd) {
        chainEnd = period.endsAt;
      }
    }
    return {
      state: 'ACTIVE',
      startsAt: current.startsAt,
      endsAt: chainEnd,
      planName: current.plan.name,
    };
  }

  const upcoming = sorted.find((p) => p.startsAt > now);
  if (upcoming) {
    return {
      state: 'UPCOMING',
      startsAt: upcoming.startsAt,
      endsAt: upcoming.endsAt,
      planName: upcoming.plan.name,
    };
  }

  const expired = sorted
    .filter((p) => p.endsAt <= now)
    .sort((a, b) => b.endsAt.getTime() - a.endsAt.getTime())[0];
  if (expired) {
    return {
      state: 'EXPIRED',
      startsAt: expired.startsAt,
      endsAt: expired.endsAt,
      planName: expired.plan.name,
    };
  }

  return null;
}
