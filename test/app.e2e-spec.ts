import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * Boots the real AppModule (guards, pipes, filters, versioning, the response
 * envelope) with the database replaced by an in-memory fake, so it runs
 * without Postgres. The fake answers only what the code under test asks for.
 */

const CLUB = 'club-1';
const OTHER_CLUB = 'club-2';

const account = (
  id: string,
  member: { id: string; clubId: string } | null,
) => ({
  id,
  email: `${id}@example.com`,
  name: `Test ${id}`,
  member: member ? { ...member, status: 'ACTIVE' } : null,
});

const accounts: Record<string, ReturnType<typeof account>> = {
  'acc-chair': account('acc-chair', { id: 'm-chair', clubId: CLUB }),
  'acc-admin': account('acc-admin', { id: 'm-admin', clubId: CLUB }),
  'acc-admin2': account('acc-admin2', { id: 'm-admin2', clubId: OTHER_CLUB }),
  'acc-treasurer': account('acc-treasurer', {
    id: 'm-treasurer',
    clubId: CLUB,
  }),
  'acc-none': account('acc-none', null),
};

/** What AccessService reads: the offices each member holds in the running term. */
const heldByMember: Record<
  string,
  { position: { name: string; accessLevel: string } }[]
> = {
  'm-chair': [
    { position: { name: 'Chairperson', accessLevel: 'officeholder' } },
  ],
  'm-admin': [
    { position: { name: 'Administrator', accessLevel: 'administrator' } },
  ],
  'm-admin2': [
    { position: { name: 'Administrator', accessLevel: 'administrator' } },
  ],
  'm-treasurer': [
    { position: { name: 'Treasurer', accessLevel: 'treasurer' } },
  ],
};

const RUNNING_TERM = {
  id: 't1',
  name: 'First term',
  startDate: new Date('2000-01-01T00:00:00.000Z'),
  endDate: new Date('2100-01-01T00:00:00.000Z'),
};

const POSITIONS = [
  {
    id: 'p-own',
    name: 'Secretary',
    unitId: null,
    requiredOffice: true,
    inVerifiedRoster: true,
  },
];

/** What GET /leadership reads: who holds each position right now. */
const HOLDERS = [
  {
    positionId: 'p-own',
    member: {
      id: 'm-chair',
      fullName: 'Amina Otieno',
      memberNumber: 'L/001',
      status: 'ACTIVE',
      account: { id: 'acc-chair' },
    },
  },
];

/** What POST /leadership/end reads: the only administrator office of the club. */
const CURRENT_FOR_END = [
  {
    id: 'a-admin',
    positionId: 'p-admin',
    memberId: 'm-admin',
    appointedAt: new Date('2026-12-05T08:00:00.000Z'),
    member: { status: 'ACTIVE', account: { id: 'acc-admin' } },
    position: { name: 'Administrator', accessLevel: 'administrator' },
    term: { name: 'First term' },
    appointer: { fullName: 'Test acc-admin' },
  },
];

describe('App (e2e)', () => {
  let app: NestExpressApplication;
  let server: App;
  let jwt: JwtService;

  const prisma = {
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
    userAccount: { findUnique: jest.fn(), create: jest.fn() },
    appointment: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    position: { findMany: jest.fn(), findFirst: jest.fn() },
    term: { findMany: jest.fn() },
    member: { findFirst: jest.fn() },
    memberEvent: { create: jest.fn() },
    auditEntry: { create: jest.fn() },
  };

  function installFakes() {
    prisma.$queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    prisma.$transaction.mockImplementation((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: typeof prisma) => Promise<unknown>)(prisma)
        : Promise.all(arg as Promise<unknown>[]),
    );

    prisma.userAccount.findUnique.mockImplementation(
      (args: { where: { id?: string } }) =>
        Promise.resolve(
          args.where.id ? (accounts[args.where.id] ?? null) : null,
        ),
    );
    prisma.userAccount.create.mockResolvedValue({
      id: 'acc-new',
      email: 'alex@example.com',
      name: 'Alex',
    });

    // Three callers read appointments; tell them apart by what they select.
    prisma.appointment.findMany.mockImplementation(
      (args: {
        where?: { memberId?: string };
        select?: Record<string, unknown>;
      }) => {
        const select = args.select ?? {};
        if ('appointer' in select) return Promise.resolve(CURRENT_FOR_END);
        if ('member' in select) return Promise.resolve(HOLDERS);
        return Promise.resolve(heldByMember[args.where?.memberId ?? ''] ?? []);
      },
    );
    prisma.appointment.findFirst.mockResolvedValue(null);
    prisma.appointment.create.mockResolvedValue({ id: 'a-new' });

    prisma.position.findMany.mockResolvedValue(POSITIONS);
    // Only club-1 owns p-own: a lookup scoped to any other club finds nothing.
    prisma.position.findFirst.mockImplementation(
      (args: { where: { id: string; clubId: string } }) =>
        Promise.resolve(
          args.where.id === 'p-own' && args.where.clubId === CLUB
            ? { id: 'p-own', name: 'Secretary', retired: false }
            : null,
        ),
    );
    prisma.term.findMany.mockResolvedValue([RUNNING_TERM]);
    prisma.member.findFirst.mockImplementation(
      (args: { where: { id: string; clubId: string } }) =>
        Promise.resolve(
          args.where.id === 'm-new' && args.where.clubId === CLUB
            ? { id: 'm-new', fullName: 'Brian Kamau', status: 'ACTIVE' }
            : null,
        ),
    );
    prisma.memberEvent.create.mockResolvedValue({});
    prisma.auditEntry.create.mockResolvedValue({});
  }

  const tokenFor = (accountId: string) =>
    jwt.signAsync({ sub: accountId, email: `${accountId}@example.com` });

  beforeAll(async () => {
    installFakes();

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    server = app.getHttpServer();
    jwt = app.get(JwtService);
  });

  beforeEach(() => jest.clearAllMocks());

  afterAll(() => app.close());

  describe('health and static files', () => {
    it('GET /api/health is public and uses the response envelope', () =>
      request(server)
        .get('/api/health')
        .expect(200)
        .expect(({ body }) => {
          expect(body.success).toBe(true);
          expect(body.data.status).toBe('ok');
        }));

    it('GET /api/health/ready reports the database as up', () =>
      request(server)
        .get('/api/health/ready')
        .expect(200)
        .expect(({ body }) => {
          expect(body.success).toBe(true);
          expect(body.data).toEqual({ status: 'ok', database: 'up' });
        }));

    it('GET /api/health/ready reports 503 when the database is down', async () => {
      prisma.$queryRaw.mockRejectedValueOnce(new Error('connection refused'));
      const { body } = await request(server)
        .get('/api/health/ready')
        .expect(503);
      expect(body.success).toBe(false);
    });

    it('serves the logo as a static asset', () =>
      request(server)
        .get('/logo-developers-mania.png')
        .expect(200)
        .expect('Content-Type', 'image/png'));
  });

  describe('private by default', () => {
    type Method = 'get' | 'post' | 'patch';
    const privateRoutes: [Method, string][] = [
      ['get', '/api/v1/users/me'],
      ['get', '/api/v1/members'],
      ['post', '/api/v1/members/import/dry-run'],
      ['post', '/api/v1/clubs'],
      ['patch', '/api/v1/clubs/current'],
      ['get', '/api/v1/leadership'],
      ['post', '/api/v1/leadership/appoint'],
      ['post', '/api/v1/leadership/end'],
      ['get', '/api/v1/attendance'],
      ['post', '/api/v1/attendance/mark'],
      ['get', '/api/v1/participation'],
    ];

    it.each(privateRoutes)(
      '%s %s refuses a request with no token (401)',
      async (method, path) => {
        const { body } = await request(server)[method](path).expect(401);
        expect(body.success).toBe(false);
        expect(body.error.code).toBe('UNAUTHENTICATED');
      },
    );

    it('refuses a garbage token', async () => {
      const { body } = await request(server)
        .get('/api/v1/leadership')
        .set('Authorization', 'Bearer not-a-real-token')
        .expect(401);
      expect(body.error.code).toBe('UNAUTHENTICATED');
    });

    it('refuses a valid token whose account no longer exists', async () => {
      const token = await tokenFor('acc-gone');
      await request(server)
        .get('/api/v1/leadership')
        .auth(token, { type: 'bearer' })
        .expect(401);
    });
  });

  describe('sign-up validation', () => {
    const good = {
      name: 'Alex',
      email: 'alex@example.com',
      password: 'Password123!',
    };

    it('rejects a missing name', async () => {
      const { name: _name, ...withoutName } = good;
      const { body } = await request(server)
        .post('/api/v1/auth/signup')
        .send(withoutName)
        .expect(400);
      expect(body.error.code).toBe('VALIDATION_FAILED');
      expect(JSON.stringify(body.error.details)).toContain('name');
    });

    it('rejects fields it does not know, such as isAdmin', async () => {
      const { body } = await request(server)
        .post('/api/v1/auth/signup')
        .send({ ...good, isAdmin: true })
        .expect(400);
      expect(JSON.stringify(body.error.details)).toContain(
        'isAdmin should not exist',
      );
      expect(prisma.userAccount.create).not.toHaveBeenCalled();
    });

    it('signs up without exposing or storing the plain password', async () => {
      const { body } = await request(server)
        .post('/api/v1/auth/signup')
        .send(good)
        .expect(201);

      expect(body.data).not.toHaveProperty('passwordHash');
      expect(body.data).not.toHaveProperty('password');
      const data = prisma.userAccount.create.mock.calls[0][0].data;
      expect(data).not.toHaveProperty('password');
      expect(typeof data.passwordHash).toBe('string');
      expect(data.passwordHash).not.toBe(good.password);
    });
  });

  describe('permissions', () => {
    it('an account with no club holds no permissions (403)', async () => {
      const token = await tokenFor('acc-none');
      const { body } = await request(server)
        .get('/api/v1/leadership')
        .auth(token, { type: 'bearer' })
        .expect(403);
      expect(body.error.code).toBe('FORBIDDEN');
    });

    it('a Chairperson can read the leadership list', async () => {
      const token = await tokenFor('acc-chair');
      const { body } = await request(server)
        .get('/api/v1/leadership')
        .auth(token, { type: 'bearer' })
        .expect(200);

      expect(body.success).toBe(true);
      expect(body.data).toEqual([
        {
          positionId: 'p-own',
          positionName: 'Secretary',
          unitId: null,
          requiredOffice: true,
          inVerifiedRoster: true,
          status: 'verified',
          holder: {
            memberId: 'm-chair',
            fullName: 'Amina Otieno',
            memberNumber: 'L/001',
          },
          hasAccount: true,
        },
      ]);
    });

    type Method = 'post' | 'patch';
    const adminOnly: [Method, string, object][] = [
      [
        'post',
        '/api/v1/leadership/appoint',
        { positionId: 'p-own', memberId: 'm-new' },
      ],
      ['post', '/api/v1/leadership/end', { positionId: 'p-own' }],
      ['post', '/api/v1/invitations', {}],
      ['patch', '/api/v1/clubs/current', {}],
      ['post', '/api/v1/clubs/current/complete', {}],
      ['post', '/api/v1/members/import/dry-run', {}],
    ];

    it.each(adminOnly)(
      'a Chairperson gets 403 on %s %s and nothing is written',
      async (method, path, payload) => {
        const token = await tokenFor('acc-chair');
        const { body } = await request(server)
          [method](path)
          .auth(token, { type: 'bearer' })
          .send(payload)
          .expect(403);
        expect(body.error.code).toBe('FORBIDDEN');
        expect(prisma.appointment.create).not.toHaveBeenCalled();
        expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
      },
    );
  });

  describe('attendance', () => {
    const ids = {
      activityId: '625e4fd5-f9cd-41e9-a9b8-45d4acf76926',
      memberId: '1f5b8bfc-3f3f-43e1-89e2-586fcdb538a5',
    };

    it('a Treasurer cannot mark attendance (403) and nothing is written', async () => {
      const token = await tokenFor('acc-treasurer');
      const { body } = await request(server)
        .post('/api/v1/attendance/mark')
        .auth(token, { type: 'bearer' })
        .send({ ...ids, status: 'present' })
        .expect(403);
      expect(body.error.code).toBe('FORBIDDEN');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a status outside present, absent and excused', async () => {
      const token = await tokenFor('acc-chair');
      const { body } = await request(server)
        .post('/api/v1/attendance/mark')
        .auth(token, { type: 'bearer' })
        .send({ ...ids, status: 'late' })
        .expect(400);
      expect(body.error.code).toBe('VALIDATION_FAILED');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a clubId smuggled into a mark', async () => {
      const token = await tokenFor('acc-chair');
      const { body } = await request(server)
        .post('/api/v1/attendance/mark')
        .auth(token, { type: 'bearer' })
        .send({ ...ids, status: 'present', clubId: OTHER_CLUB })
        .expect(400);
      expect(JSON.stringify(body.error.details)).toContain(
        'clubId should not exist',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('GET /attendance needs an activityId that is a UUID', async () => {
      const token = await tokenFor('acc-chair');
      for (const query of ['', '?activityId=nope']) {
        const { body } = await request(server)
          .get(`/api/v1/attendance${query}`)
          .auth(token, { type: 'bearer' })
          .expect(400);
        expect(body.error.code).toBe('VALIDATION_FAILED');
      }
    });
  });

  describe('tenant isolation (NFR-010)', () => {
    const appoint = { positionId: 'p-own', memberId: 'm-new' };

    it('an administrator appoints inside their own club, using the club from the token', async () => {
      const token = await tokenFor('acc-admin');
      const { body } = await request(server)
        .post('/api/v1/leadership/appoint')
        .auth(token, { type: 'bearer' })
        .send(appoint)
        .expect(201);

      expect(body.success).toBe(true);
      expect(body.data.positionId).toBe('p-own');
      expect(body.data.memberId).toBe('m-new');
      expect(body.data.termName).toBe('First term');
      expect(prisma.position.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'p-own', clubId: CLUB } }),
      );
      expect(prisma.appointment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            clubId: CLUB,
            positionId: 'p-own',
            memberId: 'm-new',
          }),
        }),
      );
    });

    it('rejects a clubId smuggled into the body and writes nothing', async () => {
      const token = await tokenFor('acc-admin');
      const { body } = await request(server)
        .post('/api/v1/leadership/appoint')
        .auth(token, { type: 'bearer' })
        .send({ ...appoint, clubId: OTHER_CLUB })
        .expect(400);

      expect(body.error.code).toBe('VALIDATION_FAILED');
      expect(JSON.stringify(body.error.details)).toContain(
        'clubId should not exist',
      );
      expect(prisma.appointment.create).not.toHaveBeenCalled();
    });

    it("an administrator of another club cannot use this club's position id", async () => {
      const token = await tokenFor('acc-admin2');
      const { body } = await request(server)
        .post('/api/v1/leadership/appoint')
        .auth(token, { type: 'bearer' })
        .send(appoint)
        .expect(404);

      expect(body.error.code).toBe('NOT_FOUND');
      expect(body.error.message).toBe('Position not found.');
      expect(prisma.position.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'p-own', clubId: OTHER_CLUB },
        }),
      );
      expect(prisma.appointment.create).not.toHaveBeenCalled();
    });

    it('an unknown or foreign member id looks like a missing member', async () => {
      const token = await tokenFor('acc-admin');
      const { body } = await request(server)
        .post('/api/v1/leadership/appoint')
        .auth(token, { type: 'bearer' })
        .send({ positionId: 'p-own', memberId: 'm-foreign' })
        .expect(404);

      expect(body.error.message).toBe('Member not found.');
      expect(prisma.appointment.create).not.toHaveBeenCalled();
    });

    it('refuses to end the only administrator who can sign in (LAST_ADMINISTRATOR)', async () => {
      const token = await tokenFor('acc-admin');
      const { body } = await request(server)
        .post('/api/v1/leadership/end')
        .auth(token, { type: 'bearer' })
        .send({ positionId: 'p-admin' })
        .expect(409);

      expect(body.error.code).toBe('LAST_ADMINISTRATOR');
      expect(prisma.appointment.updateMany).not.toHaveBeenCalled();
    });
  });
});
