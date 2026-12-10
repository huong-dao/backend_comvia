import { matchPay2sBankContent } from './pay2s-bank-content.util';

describe('matchPay2sBankContent', () => {
  it('finds the topup code when the bank appends its own reference (real MB content, 2026-12-10)', () => {
    expect(
      matchPay2sBankContent(
        'COMVIAD949FF2E 101226 15 27 17 6344ASCB02S74MGW 02S74MGW/121507',
      ),
    ).toEqual({ kind: 'topup', suffix: 'D949FF2E' });
  });

  it('finds the code when the bank prepends text', () => {
    expect(
      matchPay2sBankContent(
        'MBVCB.17320223257.141846.COMVIAD949FF2E.CT tu 0301000351079',
      ),
    ).toEqual({ kind: 'topup', suffix: 'D949FF2E' });
  });

  it('finds the code when digits are glued right after it', () => {
    expect(matchPay2sBankContent('COMVIAD949FF2E101226')).toEqual({
      kind: 'topup',
      suffix: 'D949FF2E',
    });
  });

  it('is case-insensitive and returns the suffix upper-cased', () => {
    expect(matchPay2sBankContent('chuyen tien comviad949ff2e')).toEqual({
      kind: 'topup',
      suffix: 'D949FF2E',
    });
  });

  it('recognises a subscription code, even with surrounding text', () => {
    expect(
      matchPay2sBankContent('IBFT COMVIASUBAB12CD34 FT26344408129058'),
    ).toEqual({ kind: 'subscription', suffix: 'AB12CD34' });
  });

  it.each([
    'CTY PRINT24H TT CHO CONG TY TNHH SOFTX THEO DH SOFTX V78NJ4WQAP8 271126',
    'SFX6SIG1C',
    'LEADVIEW thanh toan dot cuoi hoa don so 170 X22S5T34/156384',
    'COMVIA', // prefix without a code
    'COMVIAXYZ12345', // not hex
    '',
  ])('returns null for content without a Comvia code: %p', (content) => {
    expect(matchPay2sBankContent(content)).toBeNull();
  });

  it('returns null for missing content', () => {
    expect(matchPay2sBankContent(undefined)).toBeNull();
    expect(matchPay2sBankContent(null)).toBeNull();
  });
});
