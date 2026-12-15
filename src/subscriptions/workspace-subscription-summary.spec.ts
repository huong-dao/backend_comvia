import { summarizeWorkspaceSubscription } from './workspace-subscription-summary';

const d = (iso: string) => new Date(iso);
const period = (start: string, end: string, name = 'Gói A') => ({
  startsAt: d(start),
  endsAt: d(end),
  plan: { name },
});
const NOW = d('2026-06-15T00:00:00Z');

describe('summarizeWorkspaceSubscription', () => {
  it('returns null when the workspace never had a period', () => {
    expect(summarizeWorkspaceSubscription([], NOW)).toBeNull();
  });

  it('returns ACTIVE for the period covering now', () => {
    const result = summarizeWorkspaceSubscription(
      [period('2026-06-01T00:00:00Z', '2026-07-01T00:00:00Z')],
      NOW,
    );
    expect(result).toEqual({
      state: 'ACTIVE',
      startsAt: d('2026-06-01T00:00:00Z'),
      endsAt: d('2026-07-01T00:00:00Z'),
      planName: 'Gói A',
    });
  });

  it('chains adjacent stacked periods into the final endsAt', () => {
    const result = summarizeWorkspaceSubscription(
      [
        period('2026-07-01T00:00:00Z', '2026-08-01T00:00:00Z'),
        period('2026-06-01T00:00:00Z', '2026-07-01T00:00:00Z'),
      ],
      NOW,
    );
    expect(result?.state).toBe('ACTIVE');
    expect(result?.startsAt).toEqual(d('2026-06-01T00:00:00Z'));
    expect(result?.endsAt).toEqual(d('2026-08-01T00:00:00Z'));
  });

  it('does not chain across a gap', () => {
    const result = summarizeWorkspaceSubscription(
      [
        period('2026-06-01T00:00:00Z', '2026-07-01T00:00:00Z'),
        period('2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z'),
      ],
      NOW,
    );
    expect(result?.endsAt).toEqual(d('2026-07-01T00:00:00Z'));
  });

  it('returns the earliest UPCOMING period when nothing is running', () => {
    const result = summarizeWorkspaceSubscription(
      [
        period('2026-10-01T00:00:00Z', '2026-11-01T00:00:00Z', 'Sau'),
        period('2026-08-01T00:00:00Z', '2026-09-01T00:00:00Z', 'Sớm'),
      ],
      NOW,
    );
    expect(result).toEqual({
      state: 'UPCOMING',
      startsAt: d('2026-08-01T00:00:00Z'),
      endsAt: d('2026-09-01T00:00:00Z'),
      planName: 'Sớm',
    });
  });

  it('prefers UPCOMING over EXPIRED', () => {
    const result = summarizeWorkspaceSubscription(
      [
        period('2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'),
        period('2026-08-01T00:00:00Z', '2026-09-01T00:00:00Z'),
      ],
      NOW,
    );
    expect(result?.state).toBe('UPCOMING');
  });

  it('returns the most recently expired period as EXPIRED', () => {
    const result = summarizeWorkspaceSubscription(
      [
        period('2025-01-01T00:00:00Z', '2025-02-01T00:00:00Z', 'Cũ'),
        period('2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z', 'Mới'),
      ],
      NOW,
    );
    expect(result).toEqual({
      state: 'EXPIRED',
      startsAt: d('2026-01-01T00:00:00Z'),
      endsAt: d('2026-02-01T00:00:00Z'),
      planName: 'Mới',
    });
  });

  it('treats endsAt === now as expired (matches canSend)', () => {
    const result = summarizeWorkspaceSubscription(
      [period('2026-05-15T00:00:00Z', '2026-06-15T00:00:00Z')],
      NOW,
    );
    expect(result?.state).toBe('EXPIRED');
  });
});
