import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateClubDto } from './update-club.dto';

/** Same options as the app's global ValidationPipe. */
const errorsFor = async (payload: unknown) =>
  validate(plainToInstance(UpdateClubDto, payload) as object, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

const position = (over: Record<string, unknown> = {}) => ({
  id: 'b1c2d3e4-0000-4000-8000-000000000001',
  name: 'Secretary',
  unitId: null,
  requiredOffice: true,
  inVerifiedRoster: true,
  accessLevel: 'officeholder',
  ...over,
});

describe('UpdateClubDto', () => {
  it('accepts exactly what the setup wizard sends', async () => {
    const errors = await errorsFor({
      institution: 'Kabarak University',
      units: [{ id: 'b1c2d3e4-0000-4000-8000-000000000002', name: 'Year 1' }],
      membershipSource: 'officer_added',
      positions: [position(), position({ name: 'Treasurer', unitId: 'u1' })],
      term: { name: '2026/27', startDate: '2026-09-01', endDate: '2027-06-30' },
    });
    expect(errors).toHaveLength(0);
  });

  it('accepts an empty body (nothing to save)', async () => {
    expect(await errorsFor({})).toHaveLength(0);
  });

  it('rejects setupStatus: setup can only be finished through the complete route', async () => {
    const errors = await errorsFor({ setupStatus: 'complete' });
    expect(errors.length).toBeGreaterThan(0);
  });

  it('rejects fields that belong to creation or to another club', async () => {
    expect((await errorsFor({ shortCode: 'HACK' })).length).toBeGreaterThan(0);
    expect((await errorsFor({ clubId: 'other' })).length).toBeGreaterThan(0);
  });

  it('rejects extra fields inside a position, such as retired or exclusive', async () => {
    const errors = await errorsFor({
      positions: [position({ retired: true, exclusive: true })],
    });
    expect(errors.length).toBeGreaterThan(0);
  });

  it('rejects an access level that does not exist', async () => {
    const errors = await errorsFor({
      positions: [position({ accessLevel: 'superuser' })],
    });
    expect(errors.length).toBeGreaterThan(0);
  });

  it('rejects the database value OPEN as a membership source', async () => {
    expect(
      (await errorsFor({ membershipSource: 'OPEN' })).length,
    ).toBeGreaterThan(0);
    expect(
      (await errorsFor({ membershipSource: 'DERIVED' })).length,
    ).toBeGreaterThan(0);
  });

  it('rejects more than 50 units', async () => {
    const units = Array.from({ length: 51 }, (_, i) => ({
      id: `id-${i}`,
      name: `Unit ${i}`,
    }));
    expect((await errorsFor({ units })).length).toBeGreaterThan(0);
  });

  it('rejects a blank unit name', async () => {
    const errors = await errorsFor({ units: [{ id: 'x', name: '   ' }] });
    expect(errors.length).toBeGreaterThan(0);
  });

  it('requires unitId on a position, but allows null for the whole club', async () => {
    const { unitId, ...withoutUnit } = position();
    expect(unitId).toBeNull();
    expect(
      (await errorsFor({ positions: [withoutUnit] })).length,
    ).toBeGreaterThan(0);
    expect(
      await errorsFor({ positions: [position({ unitId: null })] }),
    ).toHaveLength(0);
  });

  it('rejects a term with an impossible or badly formatted date', async () => {
    const bad = (startDate: string) =>
      errorsFor({ term: { name: 'T', startDate, endDate: '2027-06-30' } });
    expect((await bad('2026-02-30')).length).toBeGreaterThan(0);
    expect((await bad('01/09/2026')).length).toBeGreaterThan(0);
  });
});
