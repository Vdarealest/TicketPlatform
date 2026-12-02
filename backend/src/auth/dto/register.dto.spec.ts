import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterDto } from './register.dto';

const errorsFor = async (body: Record<string, unknown>) =>
  (await validate(plainToInstance(RegisterDto, body))).map((e) => e.property);

describe('RegisterDto', () => {
  const base = { email: 'a@example.com', password: 'secret123' };

  it('requires a name, since it is shown on reviews', async () => {
    expect(await errorsFor(base)).toEqual(['name']);
  });

  it('rejects a name that is only spaces', async () => {
    expect(await errorsFor({ ...base, name: '   ' })).toEqual(['name']);
  });

  it('rejects a name over 80 characters', async () => {
    expect(await errorsFor({ ...base, name: 'a'.repeat(81) })).toEqual([
      'name',
    ]);
  });

  it('accepts a Vietnamese name', async () => {
    expect(await errorsFor({ ...base, name: 'Trần Thị Bé' })).toEqual([]);
  });
});
