import { maskPhone, normalizeVietnamPhone } from './vietnam-phone';

describe('normalizeVietnamPhone', () => {
  test('every accepted notation of a generated mobile number normalizes to the single +84 form', () => {
    let seed = 20261207;
    const next = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return (mixed ^ (mixed >>> 14)) >>> 0;
    };
    const notations: ((national: string) => string)[] = [
      national => `0${national}`, national => `84${national}`, national => `+84${national}`, national => `0084${national}`,
      national => `0${national.slice(0, 2)} ${national.slice(2, 5)} ${national.slice(5)}`,
      national => `(+84) ${national.slice(0, 3)}-${national.slice(3, 6)}-${national.slice(6)}`,
      national => `  +84.${national.slice(0, 3)}.${national.slice(3, 6)}.${national.slice(6)} `,
    ];
    const failures: string[] = [];
    for (const prefix of ['91', '37', '56', '79', '86']) {
      for (let sample = 0; sample < 40; sample += 1) {
        const national = `${prefix}${String(next() % 10000000).padStart(7, '0')}`;
        for (const notation of notations) {
          const input = notation(national);
          const result = normalizeVietnamPhone(input);
          if (!result.ok || result.e164 !== `+84${national}`) failures.push(`${JSON.stringify(input)} -> ${JSON.stringify(result)}`);
        }
      }
    }
    expect(failures).toEqual([]);
    expect(normalizeVietnamPhone('0912345678')).toEqual({ ok: true, e164: '+84912345678' });
  });

  test.each([
    ['   ', 'empty'],
    ['0912abc678', 'invalid_characters'],
    ['091+2345678', 'invalid_characters'],
    ['+14155552671', 'unsupported_country'],
    ['0014155552671', 'unsupported_country'],
    ['912345678', 'invalid_number'],
    ['09123456', 'invalid_number'],
    ['091234567890', 'invalid_number'],
    ['0112345678', 'invalid_number'],
    ['+840912345678', 'invalid_number'],
    ['02838223456', 'invalid_number'],
  ])('%s is rejected', (input, reason) => {
    expect(normalizeVietnamPhone(input)).toEqual({ ok: false, reason });
  });
});

describe('maskPhone', () => {
  test('reveals only the final three digits', () => {
    const masked = maskPhone('+84912345678');
    expect(masked).toBe('+84 ••• ••• 678');
    expect(masked).not.toContain('912345');
  });
});
