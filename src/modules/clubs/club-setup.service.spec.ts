import { jest } from '@jest/globals';
import type { PrismaService } from '../../prisma/prisma.service';
import { ErrorCode } from '../../common/errors/error-codes';
import type { ClubRow } from './club.mapper';
import { ClubSetupService } from './club-setup.service';
import type { UpdateClubDto } from './dto/update-club.dto';

const NOW = new Date('2026-11-29T10:00:00Z'); // 29 November in Nairobi

const actor = { accountId: 'acc1', clubId: 'club1', memberId: 'mem1' };

const administrator = {
  id: 'admin',
  name: 'Administrator',
  unitId: null,
  requiredOffice: true,
  inVerifiedRoster: false,
  accessLevel: 'administrator',
};

const chairperson = {
  id: 'p1',
  name: 'Chairperson',
  unitId: null,
  requiredOffice: true,
  inVerifiedRoster: true,
  accessLevel: 'officeholder',
};

const baseClub = (over: Partial<ClubRow> = {}): ClubRow => ({
  id: 'club1',
  name: 'Lish Club',
  shortCode: 'LISH',
  purpose: 'Testing',
  foundingDate: new Date('2020-01-01T00:00:00Z'),
  institution: null,
  membershipSource: null,
  setupStatus: 'in_progress',
  units: [{ id: 'u1', name: 'Year 1' }],
  positions: [administrator, chairperson],
  terms: [
    {
      name: 'First term',
      startDate: new Date('2026-11-21T00:00:00Z'),
      endDate: new Date('2027-11-20T00:00:00Z'),
    },
  ],
  ...over,
});

const draftPosition = (over: Record<string, unknown> = {}) => ({
  id: 'client-id',
  name: 'Secretary',
  unitId: null,
  requiredOffice: true,
  inVerifiedRoster: true,
  accessLevel: 'administrator',
  ...over,
});

function setup() {
  const tx = {
    $queryRaw: jest.fn(async () => []),
    club: {
      findUnique: jest.fn(async (): Promise<ClubRow | null> => baseClub()),
      update: jest.fn(async () => ({})),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    unit: {
      createMany: jest.fn(async () => ({ count: 1 })),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    position: {
      createMany: jest.fn(async () => ({ count: 1 })),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    term: { updateMany: jest.fn(async () => ({ count: 1 })) },
    appointment: {
      findMany: jest.fn(
        async (): Promise<{ positionId: string; memberId: string }[]> => [
          { positionId: 'admin', memberId: 'mem1' }, // the caller holds the Administrator office
        ],
      ),
    },
    auditEntry: { create: jest.fn(async () => ({})) },
  };
  const prisma = {
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaService;
  return { tx, service: new ClubSetupService(prisma) };
}

describe('ClubSetupService.updateClub', () => {
  it('locks the club row, saves institution and membership source, and writes an audit entry', async () => {
    const { tx, service } = setup();

    const club = await service.updateClub(
      actor,
      { institution: 'Kabarak University', membershipSource: 'officer_added' },
      NOW,
    );

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.club.update).toHaveBeenCalledWith({
      where: { id: 'club1' },
      data: { institution: 'Kabarak University', membershipSource: 'APPROVED' },
    });
    expect(tx.auditEntry.create).toHaveBeenCalledWith({
      data: {
        clubId: 'club1',
        actorUserId: 'acc1',
        action: 'club.setup.updated',
        entityType: 'club',
        entityId: 'club1',
      },
    });
    expect(club.shortCode).toBe('LISH');
  });

  it('clears the institution when an empty string is sent', async () => {
    const { tx, service } = setup();

    await service.updateClub(actor, { institution: '' }, NOW);

    expect(tx.club.update).toHaveBeenCalledWith({
      where: { id: 'club1' },
      data: { institution: null },
    });
  });

  it('changes and audits nothing for an empty body', async () => {
    const { tx, service } = setup();

    await service.updateClub(actor, {}, NOW);

    expect(tx.club.update).not.toHaveBeenCalled();
    expect(tx.auditEntry.create).not.toHaveBeenCalled();
  });

  it('does not look at appointments unless positions are sent', async () => {
    const { tx, service } = setup();

    await service.updateClub(actor, { institution: 'X' }, NOW);

    expect(tx.appointment.findMany).not.toHaveBeenCalled();
  });

  it('refuses edits once setup is complete', async () => {
    const { tx, service } = setup();
    tx.club.findUnique.mockResolvedValue(baseClub({ setupStatus: 'complete' }));

    await expect(
      service.updateClub(actor, { institution: 'X' }, NOW),
    ).rejects.toMatchObject({ code: ErrorCode.SETUP_COMPLETE });
    expect(tx.club.update).not.toHaveBeenCalled();
  });

  describe('term', () => {
    it('updates the one term row of this club', async () => {
      const { tx, service } = setup();

      await service.updateClub(
        actor,
        {
          term: {
            name: '2026/27',
            startDate: '2026-09-01',
            endDate: '2027-06-30',
          },
        },
        NOW,
      );

      expect(tx.term.updateMany).toHaveBeenCalledWith({
        where: { clubId: 'club1' },
        data: {
          name: '2026/27',
          startDate: new Date('2026-09-01T00:00:00Z'),
          endDate: new Date('2027-06-30T00:00:00Z'),
        },
      });
    });

    it('refuses a term that does not include today, before touching the database', async () => {
      const { tx, service } = setup();

      await expect(
        service.updateClub(
          actor,
          {
            term: {
              name: 'Next year',
              startDate: '2027-01-01',
              endDate: '2027-12-31',
            },
          },
          NOW,
        ),
      ).rejects.toMatchObject({ code: ErrorCode.TERM_EXCLUDES_TODAY });
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    });

    it('refuses a term that ends before it starts', async () => {
      const { service } = setup();

      await expect(
        service.updateClub(
          actor,
          {
            term: { name: 'T', startDate: '2027-01-10', endDate: '2027-01-09' },
          },
          NOW,
        ),
      ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
    });

    it('fails when more than one term row would be changed', async () => {
      const { tx, service } = setup();
      tx.term.updateMany.mockResolvedValueOnce({ count: 2 });

      await expect(
        service.updateClub(
          actor,
          {
            term: {
              name: '2026/27',
              startDate: '2026-09-01',
              endDate: '2027-06-30',
            },
          },
          NOW,
        ),
      ).rejects.toMatchObject({ code: ErrorCode.CONFLICT });
    });
  });

  describe('units', () => {
    it('creates new units and deactivates omitted ones, scoped to the club', async () => {
      const { tx, service } = setup();

      await service.updateClub(
        actor,
        { units: [{ id: 'client-id', name: 'Year 2' }] },
        NOW,
      );

      expect(tx.unit.createMany).toHaveBeenCalledWith({
        data: [{ clubId: 'club1', name: 'Year 2' }],
      });
      expect(tx.unit.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['u1'] }, clubId: 'club1' },
        data: { active: false },
      });
    });

    it('renames a unit by its id, scoped to the club', async () => {
      const { tx, service } = setup();

      await service.updateClub(
        actor,
        { units: [{ id: 'u1', name: 'Freshers' }] },
        NOW,
      );

      expect(tx.unit.updateMany).toHaveBeenCalledWith({
        where: { id: 'u1', clubId: 'club1' },
        data: { name: 'Freshers' },
      });
    });

    it('refuses to deactivate a unit an active position still uses', async () => {
      const { tx, service } = setup();
      tx.club.findUnique.mockResolvedValue(
        baseClub({
          positions: [administrator, { ...chairperson, unitId: 'u1' }],
        }),
      );

      await expect(
        service.updateClub(actor, { units: [] }, NOW),
      ).rejects.toMatchObject({ code: ErrorCode.UNIT_IN_USE });
      expect(tx.unit.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('positions', () => {
    it('creates new positions and retires unheld ones, never touching the Administrator office', async () => {
      const { tx, service } = setup();

      await service.updateClub(actor, { positions: [draftPosition()] }, NOW);

      expect(tx.position.createMany).toHaveBeenCalledWith({
        data: [
          {
            clubId: 'club1',
            name: 'Secretary',
            unitId: null,
            requiredOffice: true,
            inVerifiedRoster: true,
            accessLevel: 'administrator',
          },
        ],
      });
      expect(tx.position.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.position.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['p1'] }, clubId: 'club1' },
        data: { retired: true },
      });
    });

    it('refuses to retire a position another member holds', async () => {
      const { tx, service } = setup();
      tx.appointment.findMany.mockResolvedValue([
        { positionId: 'admin', memberId: 'mem1' },
        { positionId: 'p1', memberId: 'mem2' },
      ]);

      await expect(
        service.updateClub(actor, { positions: [] }, NOW),
      ).rejects.toMatchObject({ code: ErrorCode.POSITION_IN_USE });
      expect(tx.position.updateMany).not.toHaveBeenCalled();
    });

    it("refuses a position in a unit that is not one of this club's", async () => {
      const { service } = setup();

      await expect(
        service.updateClub(
          actor,
          { positions: [draftPosition({ unitId: 'foreign-unit' })] },
          NOW,
        ),
      ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
    });
  });
});

describe('ClubSetupService.completeClub', () => {
  it('marks setup complete once a membership source is chosen, and audits it', async () => {
    const { tx, service } = setup();
    tx.club.findUnique.mockResolvedValue(
      baseClub({ membershipSource: 'APPROVED' }),
    );

    await service.completeClub(actor, NOW);

    expect(tx.club.updateMany).toHaveBeenCalledWith({
      where: { id: 'club1', setupStatus: 'in_progress' },
      data: { setupStatus: 'complete' },
    });
    expect(tx.auditEntry.create).toHaveBeenCalledWith({
      data: {
        clubId: 'club1',
        actorUserId: 'acc1',
        action: 'club.setup.completed',
        entityType: 'club',
        entityId: 'club1',
      },
    });
  });

  it('refuses to complete without a membership source', async () => {
    const { tx, service } = setup();

    await expect(service.completeClub(actor, NOW)).rejects.toMatchObject({
      code: ErrorCode.SETUP_INCOMPLETE,
    });
    expect(tx.club.updateMany).not.toHaveBeenCalled();
  });

  it('is a no-op when setup is already complete', async () => {
    const { tx, service } = setup();
    tx.club.findUnique.mockResolvedValue(
      baseClub({ setupStatus: 'complete', membershipSource: 'APPROVED' }),
    );

    const club = await service.completeClub(actor, NOW);

    expect(club.setupStatus).toBe('complete');
    expect(tx.club.updateMany).not.toHaveBeenCalled();
    expect(tx.auditEntry.create).not.toHaveBeenCalled();
  });
});
