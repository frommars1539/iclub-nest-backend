import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CancelActivityDto } from './cancel-activity.dto';
import { CreateActivityDto } from './create-activity.dto';
import { RescheduleActivityDto } from './reschedule-activity.dto';

const ID = '3f2b8c1e-5a4d-4e6f-9a1b-2c3d4e5f6a7b';

async function check<T extends object>(cls: new () => T, plain: object) {
  const instance = plainToInstance(cls, plain);
  const errors = await validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { instance, errors };
}

const create = {
  name: 'Rehearsal',
  location: 'Hall A',
  date: '2026-12-10',
  startTime: '09:00',
  endTime: '10:30',
};

describe('CreateActivityDto', () => {
  it('accepts a club-wide activity (no unit, null or empty string)', async () => {
    for (const unitId of [undefined, null, '']) {
      const { instance, errors } = await check(CreateActivityDto, {
        ...create,
        unitId,
      });
      expect(errors).toHaveLength(0);
      expect(instance.unitId ?? null).toBeNull();
    }
  });

  it('accepts a unit id and trims the name', async () => {
    const { instance, errors } = await check(CreateActivityDto, {
      ...create,
      name: '  Rehearsal  ',
      unitId: ID,
    });
    expect(errors).toHaveLength(0);
    expect(instance.name).toBe('Rehearsal');
  });

  it('rejects a blank name, a bad time and a bad unit id', async () => {
    expect(
      (await check(CreateActivityDto, { ...create, name: '   ' })).errors,
    ).not.toHaveLength(0);
    expect(
      (await check(CreateActivityDto, { ...create, startTime: '9:00' })).errors,
    ).not.toHaveLength(0);
    expect(
      (await check(CreateActivityDto, { ...create, unitId: 'nope' })).errors,
    ).not.toHaveLength(0);
  });

  it('rejects fields it does not know', async () => {
    const { errors } = await check(CreateActivityDto, {
      ...create,
      clubId: 'other',
    });
    expect(errors).not.toHaveLength(0);
  });
});

describe('RescheduleActivityDto and CancelActivityDto', () => {
  it('need a reason', async () => {
    const reschedule = {
      id: ID,
      date: '2026-12-11',
      startTime: '09:00',
      endTime: '10:00',
    };
    expect(
      (await check(RescheduleActivityDto, { ...reschedule, reason: ' ' }))
        .errors,
    ).not.toHaveLength(0);
    expect(
      (await check(RescheduleActivityDto, { ...reschedule, reason: 'Clash' }))
        .errors,
    ).toHaveLength(0);
    expect(
      (await check(CancelActivityDto, { id: ID, reason: '' })).errors,
    ).not.toHaveLength(0);
    expect(
      (await check(CancelActivityDto, { id: ID, reason: 'Rain' })).errors,
    ).toHaveLength(0);
  });
});
