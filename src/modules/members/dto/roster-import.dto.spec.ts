import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MAX_IMPORT_ROWS } from '../roster-import.rules';
import { CommitImportDto } from './commit-import.dto';
import { DryRunImportDto } from './dry-run-import.dto';

/** Same options as the app's global ValidationPipe. */
const errorsFor = async (type: new () => object, payload: unknown) =>
  validate(plainToInstance(type, payload) as object, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

const row = (over: Record<string, unknown> = {}) => ({
  rowNumber: 2,
  memberNumber: 'CS/001',
  fullName: 'Amina Otieno',
  unit: 'Year 1',
  ...over,
});

describe('DryRunImportDto', () => {
  it('accepts what the wizard sends, including blank cells', async () => {
    const errors = await errorsFor(DryRunImportDto, {
      rows: [row(), row({ rowNumber: 3, memberNumber: '', unit: '' })],
    });
    expect(errors).toHaveLength(0);
  });

  it('rejects unknown fields in the body or in a row', async () => {
    expect(
      (await errorsFor(DryRunImportDto, { rows: [row()], clubId: 'x' })).length,
    ).toBeGreaterThan(0);
    expect(
      (await errorsFor(DryRunImportDto, { rows: [row({ role: 'admin' })] }))
        .length,
    ).toBeGreaterThan(0);
  });

  it('rejects missing or non-array rows', async () => {
    expect((await errorsFor(DryRunImportDto, {})).length).toBeGreaterThan(0);
    expect(
      (await errorsFor(DryRunImportDto, { rows: 'x' })).length,
    ).toBeGreaterThan(0);
  });

  it('rejects row numbers that are not positive whole numbers', async () => {
    for (const rowNumber of [0, -1, 1.5, '2']) {
      const errors = await errorsFor(DryRunImportDto, {
        rows: [row({ rowNumber })],
      });
      expect(errors.length).toBeGreaterThan(0);
    }
  });

  it('rejects over-long cells', async () => {
    for (const over of [
      { memberNumber: 'x'.repeat(51) },
      { fullName: 'x'.repeat(201) },
      { unit: 'x'.repeat(101) },
    ]) {
      const errors = await errorsFor(DryRunImportDto, { rows: [row(over)] });
      expect(errors.length).toBeGreaterThan(0);
    }
  });

  it('rejects more rows than the cap', async () => {
    const rows = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) =>
      row({ rowNumber: i + 1 }),
    );
    expect((await errorsFor(DryRunImportDto, { rows })).length).toBeGreaterThan(
      0,
    );
  });
});

describe('CommitImportDto', () => {
  it('accepts a report id with decisions, or without', async () => {
    expect(
      await errorsFor(CommitImportDto, {
        reportId: 'abc',
        resolutions: { '3': { action: 'exclude' } },
      }),
    ).toHaveLength(0);
    expect(await errorsFor(CommitImportDto, { reportId: 'abc' })).toHaveLength(
      0,
    );
  });

  it('rejects a missing report id and unknown fields', async () => {
    expect((await errorsFor(CommitImportDto, {})).length).toBeGreaterThan(0);
    expect(
      (await errorsFor(CommitImportDto, { reportId: 'abc', clubId: 'x' }))
        .length,
    ).toBeGreaterThan(0);
  });

  it('rejects decisions that are not an object', async () => {
    expect(
      (await errorsFor(CommitImportDto, { reportId: 'abc', resolutions: [] }))
        .length,
    ).toBeGreaterThan(0);
    expect(
      (await errorsFor(CommitImportDto, { reportId: 'abc', resolutions: 'x' }))
        .length,
    ).toBeGreaterThan(0);
  });
});
