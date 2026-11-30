import { toClubResponse, type ClubRow } from './club.mapper';

const NOW = new Date('2026-11-28T10:00:00Z'); // 28 November in Nairobi
const day = (value: string) => new Date(`${value}T00:00:00Z`);

const row = (over: Partial<ClubRow> = {}): ClubRow => ({
  id: 'club1',
  name: 'Lish Club',
  shortCode: 'LISH',
  purpose: 'Testing',
  foundingDate: day('2020-01-01'),
  institution: null,
  membershipSource: null,
  setupStatus: 'in_progress',
  units: [],
  positions: [],
  terms: [],
  ...over,
});

const administrator = {
  id: 'p1',
  name: 'Administrator',
  unitId: null,
  requiredOffice: true,
  inVerifiedRoster: false,
  accessLevel: 'administrator',
};

describe('toClubResponse', () => {
  it('shapes a club like the frontend Club type', () => {
    const club = toClubResponse(
      row({
        institution: 'Kabarak University',
        membershipSource: 'APPROVED',
        units: [{ id: 'u1', name: 'Year 1' }],
        positions: [administrator],
        terms: [
          {
            name: 'First term',
            startDate: day('2026-11-21'),
            endDate: day('2027-11-20'),
          },
        ],
      }),
      NOW,
    );

    expect(club).toEqual({
      id: 'club1',
      name: 'Lish Club',
      shortCode: 'LISH',
      purpose: 'Testing',
      foundingDate: '2020-01-01',
      institution: 'Kabarak University',
      units: [{ id: 'u1', name: 'Year 1' }],
      membershipSource: 'officer_added',
      positions: [administrator],
      term: {
        name: 'First term',
        startDate: '2026-11-21',
        endDate: '2027-11-20',
      },
      setupStatus: 'in_progress',
    });
  });

  it('leaves optional fields unset until they are saved', () => {
    const club = toClubResponse(row(), NOW);
    expect(club.institution).toBeUndefined();
    expect(club.membershipSource).toBeUndefined();
    expect(club.term).toBeUndefined();
  });

  it('uses empty strings for a purpose and founding date that were never set', () => {
    const club = toClubResponse(
      row({ purpose: null, foundingDate: null }),
      NOW,
    );
    expect(club.purpose).toBe('');
    expect(club.foundingDate).toBe('');
  });

  it('treats OPEN, which the wizard cannot choose, as unset', () => {
    expect(
      toClubResponse(row({ membershipSource: 'OPEN' }), NOW).membershipSource,
    ).toBeUndefined();
  });

  it('shows the term running today even when a later term exists', () => {
    const club = toClubResponse(
      row({
        terms: [
          {
            name: 'Next',
            startDate: day('2027-01-01'),
            endDate: day('2027-12-31'),
          },
          {
            name: 'Now',
            startDate: day('2026-09-01'),
            endDate: day('2027-06-30'),
          },
        ],
      }),
      NOW,
    );
    expect(club.term?.name).toBe('Now');
  });

  it('falls back to the latest-starting term when none is running', () => {
    const club = toClubResponse(
      row({
        terms: [
          {
            name: 'Old',
            startDate: day('2024-01-01'),
            endDate: day('2024-12-31'),
          },
          {
            name: 'Newer',
            startDate: day('2025-01-01'),
            endDate: day('2025-12-31'),
          },
        ],
      }),
      NOW,
    );
    expect(club.term?.name).toBe('Newer');
  });
});
