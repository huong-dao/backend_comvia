import { BadRequestException } from '@nestjs/common';

const DOMAIN_PATTERN = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/;

/**
 * Chuẩn hoá nguồn góp ý của website về dạng tên miền để so khớp chính xác:
 * `https://WWW.Abc.com/lien-he?x=1` → `abc.com`. Bỏ scheme, đường dẫn, query,
 * `www.`; giữ cổng. Không phải tên miền hợp lệ → 400.
 */
export function normalizeFeedbackSource(raw: string): string {
  const host = raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .split(/[/?#]/)[0]
    .replace(/^www\./, '');
  if (!host || host.length > 255 || !DOMAIN_PATTERN.test(host)) {
    throw new BadRequestException(
      'source must be a website domain such as abc.com',
    );
  }
  return host;
}
