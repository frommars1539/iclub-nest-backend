import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AppointDto } from './appoint.dto';
import { EndAppointmentDto } from './end-appointment.dto';

// The same options as the global ValidationPipe.
const options = { whitelist: true, forbidNonWhitelisted: true };

async function check<T extends object>(
  cls: new () => T,
  plain: Record<string, unknown>,
) {
  const dto = plainToInstance(cls, plain);
  const errors = await validate(dto, options);
  return { dto, errors };
}

describe('AppointDto', () => {
  it('accepts a position and a member, and trims them', async () => {
    const { dto, errors } = await check(AppointDto, {
      positionId: ' p1 ',
      memberId: ' m1 ',
    });
    expect(errors).toHaveLength(0);
    expect(dto.positionId).toBe('p1');
    expect(dto.memberId).toBe('m1');
  });

  it('accepts a known basis and rejects an unknown one', async () => {
    const ok = await check(AppointDto, {
      positionId: 'p1',
      memberId: 'm1',
      basis: 'elected',
    });
    expect(ok.errors).toHaveLength(0);

    const bad = await check(AppointDto, {
      positionId: 'p1',
      memberId: 'm1',
      basis: 'inherited',
    });
    expect(bad.errors.length).toBeGreaterThan(0);
  });

  it('rejects a missing member', async () => {
    const { errors } = await check(AppointDto, { positionId: 'p1' });
    expect(errors.length).toBeGreaterThan(0);
  });

  it('rejects fields it does not know, such as a clubId', async () => {
    const { errors } = await check(AppointDto, {
      positionId: 'p1',
      memberId: 'm1',
      clubId: 'other-club',
    });
    expect(errors.length).toBeGreaterThan(0);
  });
});

describe('EndAppointmentDto', () => {
  it('accepts a position alone', async () => {
    const { errors } = await check(EndAppointmentDto, { positionId: 'p1' });
    expect(errors).toHaveLength(0);
  });

  it('turns a blank reason into null and keeps a real one', async () => {
    const blank = await check(EndAppointmentDto, {
      positionId: 'p1',
      reason: '   ',
    });
    expect(blank.errors).toHaveLength(0);
    expect(blank.dto.reason).toBeNull();

    const real = await check(EndAppointmentDto, {
      positionId: 'p1',
      reason: ' Resigned ',
    });
    expect(real.dto.reason).toBe('Resigned');
  });

  it('rejects a reason over 500 characters', async () => {
    const { errors } = await check(EndAppointmentDto, {
      positionId: 'p1',
      reason: 'x'.repeat(501),
    });
    expect(errors.length).toBeGreaterThan(0);
  });

  it('rejects fields it does not know', async () => {
    const { errors } = await check(EndAppointmentDto, {
      positionId: 'p1',
      memberId: 'm1',
    });
    expect(errors.length).toBeGreaterThan(0);
  });
});
