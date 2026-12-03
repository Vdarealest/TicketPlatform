import { signaturesMatch } from './signature.util';

describe('signaturesMatch', () => {
  it('compares exactly, without throwing on bad input', () => {
    expect(signaturesMatch('abc123', 'abc123')).toBe(true);
    expect(signaturesMatch('abc123', 'abc124')).toBe(false);
    expect(signaturesMatch('abc123', 'abc12')).toBe(false);
    expect(signaturesMatch('abc123', 'ABC123')).toBe(false);
    expect(signaturesMatch('abc123', undefined)).toBe(false);
    expect(signaturesMatch('abc123', 123456)).toBe(false);
  });
});
