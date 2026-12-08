import { jest } from '@jest/globals';
import { ErrorCode } from '../../common/errors/error-codes';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AccessService } from '../access/access.service';
import type { UnitScope } from '../access/unit-scope.rules';
import { ActivitiesService } from './activities.service';

const actor = {
  accountId: 'acc1',
  memberId: 'm0',
  clubId: 'c1',
  name: 'Jeremy Owiti',
};
const now = new Date('2026-12-08T08:00:00.000Z');

const CLUB_WIDE: UnitScope = { clubWide: true };
const UNIT_ONLY: UnitScope = { clubWide: false, unitIds: ['u1'] };

const ADMIN_OFFICE = {
  position: { id: 'p-admin', accessLevel: 'administrator', unitId: null },
};
const UNIT_OFFICE = {
  position: { id: 'p-soprano', accessLevel: 'officeholder', unitId: 'u1' },
};

const ROW = {
  id: 'a1',
  name: 'Rehearsal',
  startsAt: new Date('2026-12-10T06:00:00.000Z'),
  endsAt: new Date('2026-12-10T07:30:00.000Z'),
  location: 'Hall A',
  unitId: null as string | null,
  status: 'SCHEDULED' as 'SCHEDULED' | 'CANCELLED',
  cancelReason: null as string | null,
};
const EVENT = {
  id: 'e1',
  at: new Date('2026-12-08T08:00:00.000Z'),
  actor: 'Jeremy Owiti',
  text: 'Scheduled',
};

const createDto = {
  name: 'Rehearsal',
  location: 'Hall A',
  date: '2026-12-10',
  startTime: '09:00',
  endTime: '10:30',
  unitId: null,
};
const rescheduleDto = {
  id: 'a1',
  date: '2026-12-11',
  startTime: '09:00',
  endTime: '10:00',
  reason: 'Clash',
};

type Fn = (args?: unknown) => Promise<unknown>;

function build(
  scope: UnitScope,
  opts: {
    held?: unknown[];
    unitFound?: boolean;
    existing?: (typeof ROW & { unitId: string | null }) | null;
    listRows?: unknown[];
  } = {},
) {
  const queryRaw = jest.fn<Fn>().mockResolvedValue([]);
  const unitFindFirst = jest
    .fn<Fn>()
    .mockResolvedValue(opts.unitFound === false ? null : { id: 'u1' });
  const appointmentFindMany = jest
    .fn<Fn>()
    .mockResolvedValue(opts.held ?? [ADMIN_OFFICE]);
  const activityCreate = jest.fn<Fn>().mockResolvedValue(ROW);
  const activityFindFirst = jest
    .fn<Fn>()
    .mockResolvedValue(opts.existing === undefined ? ROW : opts.existing);
  const activityUpdate = jest
    .fn<Fn>()
    .mockResolvedValue({ ...ROW, events: [EVENT] });
  const eventCreate = jest.fn<Fn>().mockResolvedValue(EVENT);
  const auditCreate = jest.fn<Fn>().mockResolvedValue({});
  const findMany = jest.fn<Fn>().mockResolvedValue(opts.listRows ?? []);

  const tx = {
    $queryRaw: queryRaw,
    unit: { findFirst: unitFindFirst },
    appointment: { findMany: appointmentFindMany },
    activity: {
      create: activityCreate,
      findFirst: activityFindFirst,
      update: activityUpdate,
    },
    activityEvent: { create: eventCreate },
    auditEntry: { create: auditCreate },
  };
  const transaction = jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
    fn(tx),
  );
  const prisma = { $transaction: transaction, activity: { findMany } };
  const unitScopeFor = jest
    .fn<(...args: unknown[]) => Promise<UnitScope>>()
    .mockResolvedValue(scope);

  const service = new ActivitiesService(
    prisma as unknown as PrismaService,
    { unitScopeFor } as unknown as AccessService,
  );
  return {
    service,
    transaction,
    unitScopeFor,
    unitFindFirst,
    activityCreate,
    activityUpdate,
    eventCreate,
    auditCreate,
    findMany,
  };
}

describe('ActivitiesService.create', () => {
  it('schedules a club-wide activity for an administrator', async () => {
    const t = build(CLUB_WIDE);
    const result = await t.service.create(actor, createDto, now);

    expect(t.unitScopeFor).toHaveBeenCalledWith('m0', 'activities.manage', now);
    expect(t.activityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          clubId: 'c1',
          unitId: null,
          responsiblePositionId: 'p-admin',
          startsAt: new Date('2026-12-10T06:00:00.000Z'),
          endsAt: new Date('2026-12-10T07:30:00.000Z'),
        }),
      }),
    );
    expect(t.eventCreate).toHaveBeenCalled();
    expect(t.auditCreate).toHaveBeenCalledWith({
      data: {
        clubId: 'c1',
        actorUserId: 'acc1',
        action: 'activity.created',
        entityType: 'activity',
        entityId: 'a1',
      },
    });
    expect(result).toMatchObject({
      id: 'a1',
      date: '2026-12-10',
      startTime: '09:00',
      endTime: '10:30',
      status: 'scheduled',
      canEdit: true,
    });
  });

  it('refuses a unit officer creating a club-wide activity', async () => {
    const t = build(UNIT_ONLY, { held: [UNIT_OFFICE] });
    await expect(t.service.create(actor, createDto, now)).rejects.toMatchObject(
      { code: ErrorCode.FORBIDDEN },
    );
    expect(t.transaction).not.toHaveBeenCalled();
  });

  it('refuses a unit officer creating for another unit', async () => {
    const t = build(UNIT_ONLY, { held: [UNIT_OFFICE] });
    await expect(
      t.service.create(actor, { ...createDto, unitId: 'u2' }, now),
    ).rejects.toMatchObject({ code: ErrorCode.FORBIDDEN });
    expect(t.transaction).not.toHaveBeenCalled();
  });

  it('lets a unit officer create for their own unit, recording their office', async () => {
    const t = build(UNIT_ONLY, { held: [UNIT_OFFICE] });
    await t.service.create(actor, { ...createDto, unitId: 'u1' }, now);
    expect(t.activityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          unitId: 'u1',
          responsiblePositionId: 'p-soprano',
        }),
      }),
    );
  });

  it('returns NOT_FOUND for a unit that is missing, inactive or in another club', async () => {
    const t = build(CLUB_WIDE, { unitFound: false });
    await expect(
      t.service.create(actor, { ...createDto, unitId: 'ghost' }, now),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
    expect(t.activityCreate).not.toHaveBeenCalled();
  });

  it('rejects an end that is not after the start before opening a transaction', async () => {
    const t = build(CLUB_WIDE);
    await expect(
      t.service.create(actor, { ...createDto, endTime: '09:00' }, now),
    ).rejects.toMatchObject({ code: ErrorCode.ACTIVITY_TIME_INVALID });
    expect(t.transaction).not.toHaveBeenCalled();
  });

  it('rejects a date that does not exist', async () => {
    const t = build(CLUB_WIDE);
    await expect(
      t.service.create(actor, { ...createDto, date: '2026-02-31' }, now),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
  });

  it('refuses when no held office can manage activities', async () => {
    const t = build(CLUB_WIDE, { held: [] });
    await expect(t.service.create(actor, createDto, now)).rejects.toMatchObject(
      { code: ErrorCode.FORBIDDEN },
    );
    expect(t.activityCreate).not.toHaveBeenCalled();
  });
});

describe('ActivitiesService.reschedule', () => {
  it('writes the history event and audit entry before updating, keeping the old slot in the text', async () => {
    const t = build(CLUB_WIDE);
    await t.service.reschedule(actor, rescheduleDto, now);

    expect(t.eventCreate).toHaveBeenCalledWith({
      data: {
        clubId: 'c1',
        activityId: 'a1',
        actor: 'Jeremy Owiti',
        text: 'Rescheduled from 2026-12-10 09:00–10:30. Reason: Clash',
      },
    });
    expect(t.auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'activity.rescheduled' }),
    });
    expect(t.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          startsAt: new Date('2026-12-11T06:00:00.000Z'),
          endsAt: new Date('2026-12-11T07:00:00.000Z'),
        },
      }),
    );
    expect(t.eventCreate.mock.invocationCallOrder[0]).toBeLessThan(
      t.activityUpdate.mock.invocationCallOrder[0],
    );
  });

  it("refuses a unit officer for another unit's or a club-wide activity", async () => {
    for (const unitId of ['u2', null]) {
      const t = build(UNIT_ONLY, { existing: { ...ROW, unitId } });
      await expect(
        t.service.reschedule(actor, rescheduleDto, now),
      ).rejects.toMatchObject({ code: ErrorCode.FORBIDDEN });
      expect(t.activityUpdate).not.toHaveBeenCalled();
    }
  });

  it("lets a unit officer reschedule their own unit's activity", async () => {
    const t = build(UNIT_ONLY, { existing: { ...ROW, unitId: 'u1' } });
    await expect(
      t.service.reschedule(actor, rescheduleDto, now),
    ).resolves.toBeDefined();
  });

  it('refuses a cancelled activity', async () => {
    const t = build(CLUB_WIDE, { existing: { ...ROW, status: 'CANCELLED' } });
    await expect(
      t.service.reschedule(actor, rescheduleDto, now),
    ).rejects.toMatchObject({ code: ErrorCode.ACTIVITY_CANCELLED });
  });

  it('returns NOT_FOUND for a missing or foreign activity', async () => {
    const t = build(CLUB_WIDE, { existing: null });
    await expect(
      t.service.reschedule(actor, rescheduleDto, now),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
  });

  it('rejects an end that is not after the start', async () => {
    const t = build(CLUB_WIDE);
    await expect(
      t.service.reschedule(actor, { ...rescheduleDto, endTime: '08:00' }, now),
    ).rejects.toMatchObject({ code: ErrorCode.ACTIVITY_TIME_INVALID });
    expect(t.activityUpdate).not.toHaveBeenCalled();
  });
});

describe('ActivitiesService.cancel', () => {
  it('cancels with a reason and records it', async () => {
    const t = build(CLUB_WIDE);
    await t.service.cancel(actor, { id: 'a1', reason: 'Rain' }, now);
    expect(t.eventCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ text: 'Cancelled. Reason: Rain' }),
    });
    expect(t.activityUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'CANCELLED', cancelReason: 'Rain' },
      }),
    );
    expect(t.auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ action: 'activity.cancelled' }),
    });
  });

  it('refuses an activity that is already cancelled', async () => {
    const t = build(CLUB_WIDE, { existing: { ...ROW, status: 'CANCELLED' } });
    await expect(
      t.service.cancel(actor, { id: 'a1', reason: 'Rain' }, now),
    ).rejects.toMatchObject({ code: ErrorCode.ACTIVITY_CANCELLED });
  });

  it('refuses a unit officer for another unit', async () => {
    const t = build(UNIT_ONLY, { existing: { ...ROW, unitId: 'u2' } });
    await expect(
      t.service.cancel(actor, { id: 'a1', reason: 'Rain' }, now),
    ).rejects.toMatchObject({ code: ErrorCode.FORBIDDEN });
  });
});

describe('ActivitiesService.list', () => {
  it("shows every activity of the caller's club and flags which the caller may edit", async () => {
    const rows = [
      { ...ROW, id: 'a1', unitId: null, events: [] },
      { ...ROW, id: 'a2', unitId: 'u1', events: [] },
      { ...ROW, id: 'a3', unitId: 'u2', events: [] },
    ];
    const t = build(UNIT_ONLY, { listRows: rows });
    const result = await t.service.list(actor, now);

    expect(t.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clubId: 'c1' } }),
    );
    expect(result.map((r) => [r.id, r.canEdit])).toEqual([
      ['a1', false],
      ['a2', true],
      ['a3', false],
    ]);
  });

  it('marks everything editable for a club-wide scope', async () => {
    const t = build(CLUB_WIDE, {
      listRows: [{ ...ROW, unitId: 'u2', events: [] }],
    });
    const result = await t.service.list(actor, now);
    expect(result[0].canEdit).toBe(true);
  });
});
