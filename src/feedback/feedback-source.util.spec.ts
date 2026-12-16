import { BadRequestException } from '@nestjs/common';
import { normalizeFeedbackSource } from './feedback-source.util';

describe('normalizeFeedbackSource', () => {
  it.each([
    ['abc.com', 'abc.com'],
    ['  ABC.com ', 'abc.com'],
    ['https://www.Abc.com/lien-he?x=1#top', 'abc.com'],
    ['http://sub.abc.com:8080/path', 'sub.abc.com:8080'],
    ['localhost', 'localhost'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeFeedbackSource(input)).toBe(expected);
  });

  it.each(['', '   ', 'https://', 'a b.com', 'user@abc.com', '-abc.com'])(
    'rejects %j',
    (input) => {
      expect(() => normalizeFeedbackSource(input)).toThrow(BadRequestException);
    },
  );
});
