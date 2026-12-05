import { jest } from '@jest/globals';
import { ErrorCode } from '../../common/errors/error-codes';
import { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { LeadershipService } from './leadership.service';

const NOW = new Date('2026-12-05T09:00:00.000Z');
const actor = {
  accountId: 'acc1',
  memberId: 'm0',
  clubId: 'c1',
  name: 'Jeremy Owiti',
};

type Fn = (args: unknown) => Promise<unknown>;
type RawFn = (...args: unknown[]) => Promise<unknown>;

const RUNNING_TERM = {
  id: 't1',
  name: '2026',
  startDate: new Date('2026-07-01T00:00:00.000Z'),
  endDate: new Date('2027-06-30T00:00:00.000Z'),
};
const ENDED_TERM = {
  id: 't0',
  name: '2025',
  startDate: new Date('2025-07-01T00:00:00.000Z'),
  endDate: new Date('2026-06-30T00:00:00.000Z'),
};

const SECRETARY = { id: 'p1', name: 'Secretary', retired: false };
const AMINA = { id: 'm1', fullName: 'Amina Otieno', status: 'ACTIVE' };

function buildAppoint(
  opts: {
    terms?: unknown[];
    position?: unknown;
    member?: unknown;
    holder?: unknown;
    createError?: unknown;
  } = {},
) {
  const termFindMany = jest
    .fn<Fn>()
    .mockResolvedValue(opts.terms ?? [RUNNING_TERM]);
  const positionFindFirst = jest
    .fn<Fn>()
    .mockResolvedValue(opts.position === undefined ? SECRETARY : opts.position);
  const queryRaw = jest.fn<RawFn>().mockResolvedValue([]);
  const memberFindFirst = jest
    .fn<Fn>()
    .mockResolvedValue(opts.member === undefined ? AMINA : opts.member);
  const appointmentFindFirst = jest
    .fn<Fn>()
    .mockResolvedValue(opts.holder === undefined ? null : opts.holder);
  const appointmentCreate = jest.fn<Fn>();
  if (opts.createError) {
    appointmentCreate.mockRejectedValue(opts.createError);
  } else {
    appointmentCreate.mockResolvedValue({ id: 'a1' });
  }
  const eventCreate = jest.fn<Fn>().mockResolvedValue({});
  const auditCreate = jest.fn<Fn>().mockResolvedValue({});

  const tx = {
    term: { findMany: termFindMany },
    position: { findFirst: positionFindFirst },
    $queryRaw: queryRaw,
    member: { findFirst: memberFindFirst },
    appointment: { findFirst: appointmentFindFirst, create: appointmentCreate },
    memberEvent: { create: eventCreate },
    auditEntry: { create: auditCreate },
  };
  const transaction = jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
    fn(tx),
  );
  const service = new LeadershipService({
    $transaction: transaction,
  } as unknown as PrismaService);
  return {
    service,
    positionFindFirst,
    queryRaw,
    memberFindFirst,
    appointmentCreate,
    eventCreate,
    auditCreate,
  };
}

const request = { positionId: 'p1', memberId: 'm1' };

describe('LeadershipService.appoint', () => {
  it('appoints, writes the history event and the audit entry', async () => {
    const t = buildAppoint();
    const result = await t.service.appoint(actor, request, NOW);

    expect(t.appointmentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          clubId: 'c1',
          positionId: 'p1',
          memberId: 'm1',
          termId: 't1',
          appointedBy: 'm0',
          appointedAt: NOW,
          basis: 'APPOINTED',
        },
      }),
    );
    expect(t.eventCreate).toHaveBeenCalledWith({
      data: {
        clubId: 'c1',
        memberId: 'm1',
        actor: 'Jeremy Owiti',
        text: 'Appointed Secretary, Term 2026',
      },
    });
    expect(t.auditCreate).toHaveBeenCalledWith({
      data: {
        clubId: 'c1',
        actorUserId: 'acc1',
        action: 'leadership.appointed',
        entityType: 'appointment',
        entityId: 'a1',
      },
    });
    expect(result).toEqual({
      id: 'a1',
      positionId: 'p1',
      memberId: 'm1',
      termName: '2026',
      appointedAt: NOW.toISOString(),
      appointedBy: 'Jeremy Owiti',
    });
  });

  it('uses the basis the caller sent', async () => {
    const t = buildAppoint();
    await t.service.appoint(actor, { ...request, basis: 'elected' }, NOW);
    expect(t.appointmentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ basis: 'ELECTED' }),
      }),
    );
  });

  it('looks the position and the member up only in the caller club', async () => {
    const t = buildAppoint();
    await t.service.appoint(actor, request, NOW);
    expect(t.positionFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'p1', clubId: 'c1' } }),
    );
    expect(t.memberFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'm1', clubId: 'c1' } }),
    );
  });

  it('locks the nominee before it writes anything', async () => {
    const t = buildAppoint();
    await t.service.appoint(actor, request, NOW);
    expect(t.queryRaw).toHaveBeenCalledTimes(1);
    expect(t.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      t.appointmentCreate.mock.invocationCallOrder[0],
    );
  });

  it('refuses when no term is running', async () => {
    const t = buildAppoint({ terms: [ENDED_TERM] });
    await expect(t.service.appoint(actor, request, NOW)).rejects.toMatchObject({
      code: ErrorCode.TERM_ENDED,
    });
    expect(t.appointmentCreate).not.toHaveBeenCalled();
  });

  it('returns NOT_FOUND for a position that is not in the club', async () => {
    const t = buildAppoint({ position: null });
    await expect(t.service.appoint(actor, request, NOW)).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
    expect(t.appointmentCreate).not.toHaveBeenCalled();
  });

  it('returns NOT_FOUND for a member that is not in the club', async () => {
    const t = buildAppoint({ member: null });
    await expect(t.service.appoint(actor, request, NOW)).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
    expect(t.appointmentCreate).not.toHaveBeenCalled();
  });

  it('refuses a retired position', async () => {
    const t = buildAppoint({ position: { ...SECRETARY, retired: true } });
    await expect(t.service.appoint(actor, request, NOW)).rejects.toMatchObject({
      code: ErrorCode.CONFLICT,
    });
    expect(t.appointmentCreate).not.toHaveBeenCalled();
  });

  it('refuses an inactive or departed member', async () => {
    for (const status of ['INACTIVE', 'DEPARTED']) {
      const t = buildAppoint({ member: { ...AMINA, status } });
      await expect(
        t.service.appoint(actor, request, NOW),
      ).rejects.toMatchObject({ code: ErrorCode.MEMBER_NOT_ACTIVE });
      expect(t.appointmentCreate).not.toHaveBeenCalled();
    }
  });

  it('refuses an occupied position and writes nothing', async () => {
    const t = buildAppoint({ holder: { member: { fullName: 'Brian Kamau' } } });
    await expect(t.service.appoint(actor, request, NOW)).rejects.toMatchObject({
      code: ErrorCode.POSITION_OCCUPIED,
    });
    expect(t.appointmentCreate).not.toHaveBeenCalled();
    expect(t.eventCreate).not.toHaveBeenCalled();
  });

  it('maps a unique violation (a lost race) to POSITION_OCCUPIED', async () => {
    const duplicate = new Prisma.PrismaClientKnownRequestError('duplicate', {
      code: 'P2002',
      clientVersion: 'test',
    });
    const t = buildAppoint({ createError: duplicate });
    await expect(t.service.appoint(actor, request, NOW)).rejects.toMatchObject({
      code: ErrorCode.POSITION_OCCUPIED,
    });
  });

  it('rethrows errors it does not recognise', async () => {
    const t = buildAppoint({ createError: new Error('boom') });
    await expect(t.service.appoint(actor, request, NOW)).rejects.toThrow(
      'boom',
    );
  });
});

const appt = (over: Record<string, unknown> = {}) => ({
  id: 'a1',
  positionId: 'p1',
  memberId: 'm1',
  appointedAt: new Date('2026-07-01T08:00:00.000Z'),
  member: { status: 'ACTIVE', account: { id: 'acc1' } },
  position: { name: 'Secretary', accessLevel: 'officeholder' },
  term: { name: '2026' },
  appointer: { fullName: 'Jeremy Owiti' },
  ...over,
});

const adminAppt = (over: Record<string, unknown> = {}) =>
  appt({
    position: { name: 'Administrator', accessLevel: 'administrator' },
    ...over,
  });

function buildEnd(opts: { current?: unknown[]; claimed?: number } = {}) {
  const queryRaw = jest.fn<RawFn>().mockResolvedValue([]);
  const findMany = jest.fn<Fn>().mockResolvedValue(opts.current ?? [appt()]);
  const updateMany = jest
    .fn<Fn>()
    .mockResolvedValue({ count: opts.claimed ?? 1 });
  const eventCreate = jest.fn<Fn>().mockResolvedValue({});
  const auditCreate = jest.fn<Fn>().mockResolvedValue({});

  const tx = {
    $queryRaw: queryRaw,
    appointment: { findMany, updateMany },
    memberEvent: { create: eventCreate },
    auditEntry: { create: auditCreate },
  };
  const transaction = jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) =>
    fn(tx),
  );
  const service = new LeadershipService({
    $transaction: transaction,
  } as unknown as PrismaService);
  return { service, queryRaw, findMany, updateMany, eventCreate, auditCreate };
}

describe('LeadershipService.end', () => {
  it('ends the open appointment with a reason, and keeps the row', async () => {
    const t = buildEnd();
    const result = await t.service.end(
      actor,
      { positionId: 'p1', reason: 'Resigned' },
      NOW,
    );

    expect(t.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', clubId: 'c1', endedAt: null },
      data: { endedAt: NOW, endReason: 'Resigned' },
    });
    expect(t.eventCreate).toHaveBeenCalledWith({
      data: {
        clubId: 'c1',
        memberId: 'm1',
        actor: 'Jeremy Owiti',
        text: 'Left office: Secretary',
      },
    });
    expect(t.auditCreate).toHaveBeenCalledWith({
      data: {
        clubId: 'c1',
        actorUserId: 'acc1',
        action: 'leadership.appointment_ended',
        entityType: 'appointment',
        entityId: 'a1',
      },
    });
    expect(result).toEqual({
      id: 'a1',
      positionId: 'p1',
      memberId: 'm1',
      termName: '2026',
      appointedAt: '2026-07-01T08:00:00.000Z',
      appointedBy: 'Jeremy Owiti',
      endedAt: NOW.toISOString(),
    });
  });

  it('stores no reason when none is given', async () => {
    const t = buildEnd();
    await t.service.end(actor, { positionId: 'p1' }, NOW);
    expect(t.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { endedAt: NOW, endReason: null },
      }),
    );
  });

  it('locks the club before it reads the current appointments', async () => {
    const t = buildEnd();
    await t.service.end(actor, { positionId: 'p1' }, NOW);
    expect(t.queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      t.findMany.mock.invocationCallOrder[0],
    );
  });

  it('returns NOT_FOUND when the position has no current holder', async () => {
    const t = buildEnd({ current: [appt({ positionId: 'other' })] });
    await expect(
      t.service.end(actor, { positionId: 'p1' }, NOW),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
    expect(t.updateMany).not.toHaveBeenCalled();
  });

  it('refuses to end the only active administrator office', async () => {
    const t = buildEnd({ current: [adminAppt()] });
    await expect(
      t.service.end(actor, { positionId: 'p1' }, NOW),
    ).rejects.toMatchObject({ code: ErrorCode.LAST_ADMINISTRATOR });
    expect(t.updateMany).not.toHaveBeenCalled();
    expect(t.eventCreate).not.toHaveBeenCalled();
  });

  it('does not count an administrator who has no account', async () => {
    const t = buildEnd({
      current: [
        adminAppt(),
        adminAppt({
          id: 'a2',
          positionId: 'p2',
          memberId: 'm2',
          member: { status: 'ACTIVE', account: null },
        }),
      ],
    });
    await expect(
      t.service.end(actor, { positionId: 'p1' }, NOW),
    ).rejects.toMatchObject({ code: ErrorCode.LAST_ADMINISTRATOR });
    expect(t.updateMany).not.toHaveBeenCalled();
  });

  it('allows it while another active administrator office remains', async () => {
    const t = buildEnd({
      current: [
        adminAppt(),
        adminAppt({ id: 'a2', positionId: 'p2', memberId: 'm2' }),
      ],
    });
    await expect(
      t.service.end(actor, { positionId: 'p1' }, NOW),
    ).resolves.toBeDefined();
    expect(t.updateMany).toHaveBeenCalledTimes(1);
  });

  it('returns NOT_FOUND if the appointment was ended by someone else first', async () => {
    const t = buildEnd({ claimed: 0 });
    await expect(
      t.service.end(actor, { positionId: 'p1' }, NOW),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
    expect(t.eventCreate).not.toHaveBeenCalled();
  });
});

describe('LeadershipService.list', () => {
  function buildList(positions: unknown[], holders: unknown[]) {
    const positionFindMany = jest.fn<Fn>().mockResolvedValue(positions);
    const appointmentFindMany = jest.fn<Fn>().mockResolvedValue(holders);
    const service = new LeadershipService({
      position: { findMany: positionFindMany },
      appointment: { findMany: appointmentFindMany },
    } as unknown as PrismaService);
    return { service, positionFindMany, appointmentFindMany };
  }

  it('refuses an account with no club', async () => {
    const t = buildList([], []);
    await expect(t.service.list(null, NOW)).rejects.toMatchObject({
      code: ErrorCode.FORBIDDEN,
    });
    expect(t.positionFindMany).not.toHaveBeenCalled();
  });

  it("reads only the caller's club, live positions and open appointments", async () => {
    const t = buildList([], []);
    await t.service.list('c1', NOW);
    expect(t.positionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { clubId: 'c1', retired: false } }),
    );
    expect(t.appointmentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ clubId: 'c1', endedAt: null }),
      }),
    );
  });

  it('marks each row verified, needing review, or vacant', async () => {
    const t = buildList(
      [
        {
          id: 'p1',
          name: 'Chairperson',
          unitId: null,
          requiredOffice: true,
          inVerifiedRoster: true,
        },
        {
          id: 'p2',
          name: 'Secretary',
          unitId: 'u1',
          requiredOffice: false,
          inVerifiedRoster: false,
        },
        {
          id: 'p3',
          name: 'Treasurer',
          unitId: null,
          requiredOffice: false,
          inVerifiedRoster: true,
        },
      ],
      [
        {
          positionId: 'p1',
          member: {
            id: 'm1',
            fullName: 'Amina Otieno',
            memberNumber: 'CS/001',
            status: 'ACTIVE',
            account: { id: 'acc1' },
          },
        },
        {
          positionId: 'p2',
          member: {
            id: 'm2',
            fullName: 'Brian Kamau',
            memberNumber: null,
            status: 'DEPARTED',
            account: null,
          },
        },
      ],
    );

    const rows = await t.service.list('c1', NOW);

    expect(rows).toEqual([
      {
        positionId: 'p1',
        positionName: 'Chairperson',
        unitId: null,
        requiredOffice: true,
        inVerifiedRoster: true,
        status: 'verified',
        holder: {
          memberId: 'm1',
          fullName: 'Amina Otieno',
          memberNumber: 'CS/001',
        },
        hasAccount: true,
      },
      {
        positionId: 'p2',
        positionName: 'Secretary',
        unitId: 'u1',
        requiredOffice: false,
        inVerifiedRoster: false,
        status: 'attention',
        holder: { memberId: 'm2', fullName: 'Brian Kamau', memberNumber: '' },
        hasAccount: false,
      },
      {
        positionId: 'p3',
        positionName: 'Treasurer',
        unitId: null,
        requiredOffice: false,
        inVerifiedRoster: true,
        status: 'vacant',
        holder: null,
        hasAccount: false,
      },
    ]);
  });
});
