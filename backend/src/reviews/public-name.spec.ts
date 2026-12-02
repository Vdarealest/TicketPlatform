import { publicName } from './reviews.service';

describe('publicName', () => {
  it('uses the name when there is one', () => {
    expect(publicName({ id: 1, name: ' Gia Vy ', email: 'x@y.z' })).toBe(
      'Gia Vy',
    );
  });

  it('masks the email when there is no name, never showing the domain', () => {
    const shown = publicName({
      id: 1,
      name: '',
      email: 'tester.user@vietix.test',
    });
    expect(shown).toBe('t******r');
    expect(shown).not.toContain('@');
    expect(
      publicName({ id: 1, name: null as unknown as string, email: 'ab@x.y' }),
    ).toBe('a*b');
  });

  it('falls back to the account number when the email is too short', () => {
    expect(publicName({ id: 7, name: '', email: 'a@x.y' })).toBe(
      'Khách hàng #7',
    );
  });
});
