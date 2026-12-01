/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import crypto from 'crypto';
import { PrismaClient, Prisma } from '@feedbackhub/database';

const hasRealPostgres = Boolean(process.env.DATABASE_URL_REAL);

describe.skipIf(!hasRealPostgres)('PostgreSQL Row-Level Security (RLS) Integration Tests', () => {
  let prisma: PrismaClient;
  let tenantA: any;
  let tenantB: any;
  let userA: any;
  let userB: any;
  let userPreMember: any;
  let invitationA: any;
  let rawTokenA: string;

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: {
        db: { url: process.env.DATABASE_URL_REAL },
      },
    });
    await prisma.$connect();

    // 1. Create Tenant A and User A
    tenantA = await prisma.company.create({
      data: {
        name: 'Tenant Alpha (RLS)',
        slug: `alpha-rls-${Date.now()}`,
        status: 'ACTIVE',
        isActive: true,
      },
    });

    userA = await prisma.platformUser.create({
      data: {
        email: `usera-${Date.now()}@alpha.com`,
        fullName: 'User Alpha',
        passwordHash: 'hash',
        isEmailVerified: true,
        status: 'ACTIVE',
      },
    });

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;
      await tx.companyMembership.create({
        data: {
          companyId: tenantA.id,
          userId: userA.id,
          role: 'OWNER',
          status: 'ACTIVE',
        },
      });
    });

    // 2. Create Tenant B and User B
    tenantB = await prisma.company.create({
      data: {
        name: 'Tenant Beta (RLS)',
        slug: `beta-rls-${Date.now()}`,
        status: 'ACTIVE',
        isActive: true,
      },
    });

    userB = await prisma.platformUser.create({
      data: {
        email: `userb-${Date.now()}@beta.com`,
        fullName: 'User Beta',
        passwordHash: 'hash',
        isEmailVerified: true,
        status: 'ACTIVE',
      },
    });

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantB.id}, true)`;
      await tx.companyMembership.create({
        data: {
          companyId: tenantB.id,
          userId: userB.id,
          role: 'OWNER',
          status: 'ACTIVE',
        },
      });
    });

    // 3. Create Pre-membership invitee user (not a member of any company yet)
    userPreMember = await prisma.platformUser.create({
      data: {
        email: `invitee-${Date.now()}@invited.com`,
        fullName: 'Pre-membership Invitee',
        passwordHash: 'hash',
        isEmailVerified: true,
        status: 'ACTIVE',
      },
    });

    // 4. Create an invitation in Tenant A
    rawTokenA = crypto.randomBytes(32).toString('hex');
    const tokenHashA = crypto.createHash('sha256').update(rawTokenA).digest('hex');

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;
      invitationA = await tx.companyInvitation.create({
        data: {
          companyId: tenantA.id,
          invitedByUserId: userA.id,
          email: userPreMember.email,
          role: 'MANAGER',
          tokenHash: tokenHashA,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      });
    });
  });

  afterAll(async () => {
    if (prisma) {
      // Clean up Tenant A records within Tenant A context
      if (tenantA) {
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;
          await tx.companyInvitation.deleteMany({ where: { companyId: tenantA.id } });
          await tx.companyMembership.deleteMany({ where: { companyId: tenantA.id } });
          await tx.company.delete({ where: { id: tenantA.id } });
        });
      }

      // Clean up Tenant B records within Tenant B context
      if (tenantB) {
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantB.id}, true)`;
          await tx.companyMembership.deleteMany({ where: { companyId: tenantB.id } });
          await tx.company.delete({ where: { id: tenantB.id } });
        });
      }

      // Clean up platform users
      if (userA) await prisma.platformUser.delete({ where: { id: userA.id } }).catch(() => {});
      if (userB) await prisma.platformUser.delete({ where: { id: userB.id } }).catch(() => {});
      if (userPreMember) await prisma.platformUser.delete({ where: { id: userPreMember.id } }).catch(() => {});

      await prisma.$disconnect();
    }
  });

  describe('Tenant Membership RLS Isolation', () => {
    it('enforces that Tenant A context can only query Tenant A memberships', async () => {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;

        const memberships = await tx.companyMembership.findMany();
        expect(memberships.length).toBeGreaterThan(0);
        for (const m of memberships) {
          expect(m.companyId).toBe(tenantA.id);
          expect(m.companyId).not.toBe(tenantB.id);
        }
      });
    });

    it('enforces that Tenant A context cannot read, update, or delete Tenant B memberships', async () => {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;

        // Read Tenant B's membership row -> should return null
        const crossTenantRead = await tx.companyMembership.findFirst({
          where: { companyId: tenantB.id },
        });
        expect(crossTenantRead).toBeNull();

        // Update Tenant B's membership row -> should affect 0 rows
        const crossTenantUpdate = await tx.companyMembership.updateMany({
          where: { companyId: tenantB.id },
          data: { role: 'MANAGER' },
        });
        expect(crossTenantUpdate.count).toBe(0);

        // Delete Tenant B's membership row -> should affect 0 rows
        const crossTenantDelete = await tx.companyMembership.deleteMany({
          where: { companyId: tenantB.id },
        });
        expect(crossTenantDelete.count).toBe(0);
      });
    });

    it('fails closed when tenant context is missing (returns 0 rows for un-scoped queries)', async () => {
      await prisma.$transaction(async (tx) => {
        // No app.current_tenant_id and no app.current_user_id set!
        const memberships = await tx.companyMembership.findMany();
        expect(memberships).toEqual([]);
      });
    });

    it('allows a user to query their own memberships across tenants using platform user context', async () => {
      await prisma.$transaction(async (tx) => {
        // Platform user context: app.current_user_id set, no app.current_tenant_id
        await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userA.id}, true)`;

        const userMemberships = await tx.companyMembership.findMany();
        expect(userMemberships.length).toBeGreaterThan(0);
        for (const m of userMemberships) {
          expect(m.userId).toBe(userA.id);
          expect(m.userId).not.toBe(userB.id);
        }
      });
    });
  });

  describe('Company Invitation RLS & Pre-Membership Acceptance', () => {
    it('enforces that Tenant A context can access Tenant A invitations but not Tenant B invitations', async () => {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;

        const invitations = await tx.companyInvitation.findMany();
        expect(invitations.length).toBeGreaterThan(0);
        for (const inv of invitations) {
          expect(inv.companyId).toBe(tenantA.id);
        }

        // Attempting to query Tenant B invitations returns empty
        const crossInv = await tx.companyInvitation.findMany({
          where: { companyId: tenantB.id },
        });
        expect(crossInv).toEqual([]);
      });
    });

    it('enforces that Tenant B context cannot see, revoke, or mutate Tenant A invitations', async () => {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantB.id}, true)`;

        const inv = await tx.companyInvitation.findUnique({
          where: { id: invitationA.id },
        });
        expect(inv).toBeNull();

        const updateRes = await tx.companyInvitation.updateMany({
          where: { id: invitationA.id },
          data: { status: 'REVOKED' },
        });
        expect(updateRes.count).toBe(0);
      });
    });

    it('allows a pre-membership user to resolve and accept an invitation under app.invitation_token_hash', async () => {
      const tokenHash = crypto.createHash('sha256').update(rawTokenA).digest('hex');

      // Pre-membership acceptance workflow
      await prisma.$transaction(async (tx) => {
        // 1. Set invitation token context (pre-membership pathway)
        await tx.$executeRaw`SELECT set_config('app.invitation_token_hash', ${tokenHash}, true)`;
        await tx.$executeRaw`SELECT set_config('app.current_user_id', ${userPreMember.id}, true)`;

        // Resolve invitation by tokenHash
        const resolved = await tx.companyInvitation.findUnique({
          where: { tokenHash },
        });
        expect(resolved).toBeDefined();
        expect(resolved?.id).toBe(invitationA.id);
        expect(resolved?.email).toBe(userPreMember.email);

        // 2. Transition transaction into tenant context
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${resolved!.companyId}, true)`;

        // Mark accepted
        const acceptUpdate = await tx.companyInvitation.updateMany({
          where: { id: resolved!.id, status: 'PENDING' },
          data: { status: 'ACCEPTED' },
        });
        expect(acceptUpdate.count).toBe(1);

        // Create membership
        const createdMembership = await tx.companyMembership.create({
          data: {
            companyId: resolved!.companyId,
            userId: userPreMember.id,
            role: resolved!.role,
            status: 'ACTIVE',
          },
        });
        expect(createdMembership.status).toBe('ACTIVE');
        expect(createdMembership.role).toBe('MANAGER');
      });

      // Verify that after acceptance, the new member can access Tenant A within Tenant A context
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;
        const memberRow = await tx.companyMembership.findUnique({
          where: {
            companyId_userId: {
              companyId: tenantA.id,
              userId: userPreMember.id,
            },
          },
        });
        expect(memberRow).toBeDefined();
        expect(memberRow?.status).toBe('ACTIVE');
      });
    });

    it('fails closed when invitation token context is missing (returns 0 invitations)', async () => {
      await prisma.$transaction(async (tx) => {
        // No tenant context and no token hash set
        const invitations = await tx.companyInvitation.findMany();
        expect(invitations).toEqual([]);
      });
    });

    it('persists EXPIRED status under app.invitation_token_hash when an expired invitation is processed and commits without rollback', async () => {
      const expiredRawToken = crypto.randomBytes(32).toString('hex');
      const expiredTokenHash = crypto.createHash('sha256').update(expiredRawToken).digest('hex');

      const expiredInv = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;
        return tx.companyInvitation.create({
          data: {
            companyId: tenantA.id,
            invitedByUserId: userA.id,
            email: 'expired-pg-test@example.com',
            role: 'MANAGER',
            tokenHash: expiredTokenHash,
            status: 'PENDING',
            expiresAt: new Date(Date.now() - 10_000),
          },
        });
      });

      // Execute atomic conditional expiration update under token hash context
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.invitation_token_hash', ${expiredTokenHash}, true)`;
        const now = new Date();
        const updateRes = await tx.companyInvitation.updateMany({
          where: {
            id: expiredInv.id,
            tokenHash: expiredTokenHash,
            status: 'PENDING',
            expiresAt: { lte: now },
          },
          data: { status: 'EXPIRED' },
        });
        expect(updateRes.count).toBe(1);
      });

      // Confirm committed status is EXPIRED under Tenant A context
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;
        const persisted = await tx.companyInvitation.findUnique({
          where: { id: expiredInv.id },
        });
        expect(persisted?.status).toBe('EXPIRED');
      });
    });
  });

  describe('Tenant Context Transaction Isolation & Connection Pooling', () => {
    it('sets context strictly inside transaction and clears immediately upon commit/rollback', async () => {
      // 1. Transaction sets context
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;
        const val = await tx.$queryRaw<Array<{ current_setting: string }>>`SELECT current_setting('app.current_tenant_id', true)`;
        expect(val[0].current_setting).toBe(tenantA.id);
      });

      // 2. Next transaction on connection pool must see empty setting
      await prisma.$transaction(async (tx) => {
        const val = await tx.$queryRaw<Array<{ current_setting: string }>>`SELECT current_setting('app.current_tenant_id', true)`;
        expect(val[0].current_setting === '' || val[0].current_setting === null).toBe(true);
      });
    });

    it('clears context immediately upon transaction rollback', async () => {
      try {
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;
          throw new Error('Intentional Rollback');
        });
      } catch (err: any) {
        expect(err.message).toBe('Intentional Rollback');
      }

      // Next transaction must see empty setting
      await prisma.$transaction(async (tx) => {
        const val = await tx.$queryRaw<Array<{ current_setting: string }>>`SELECT current_setting('app.current_tenant_id', true)`;
        expect(val[0].current_setting === '' || val[0].current_setting === null).toBe(true);
      });
    });

    it('maintains independent contexts across concurrent transactions without cross-contamination', async () => {
      const taskA = prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;
        // Artificial delay to allow concurrent execution overlap
        await new Promise((resolve) => setTimeout(resolve, 50));
        const val = await tx.$queryRaw<Array<{ current_setting: string }>>`SELECT current_setting('app.current_tenant_id', true)`;
        return val[0].current_setting;
      });

      const taskB = prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantB.id}, true)`;
        await new Promise((resolve) => setTimeout(resolve, 50));
        const val = await tx.$queryRaw<Array<{ current_setting: string }>>`SELECT current_setting('app.current_tenant_id', true)`;
        return val[0].current_setting;
      });

      const [resA, resB] = await Promise.all([taskA, taskB]);
      expect(resA).toBe(tenantA.id);
      expect(resB).toBe(tenantB.id);
    });
  });

  describe('Analytics APIs Row-Level Security (RLS) Integration', () => {
    let analyticsService: any;
    let formA: any;
    let formB: any;
    let questionA: any;

    beforeAll(async () => {
      const { AnalyticsService } = await import('../../analytics/analytics.service');
      const { PrismaService } = await import('../../prisma/prisma.service');
      const apiPrisma = new PrismaService();
      (apiPrisma as any).isInMemory = false;
      analyticsService = new AnalyticsService(apiPrisma);

      // Seed form for Tenant A under Tenant A context
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;
        formA = await tx.feedbackForm.create({
          data: {
            companyId: tenantA.id,
            title: 'Tenant Alpha CSAT',
            slug: `alpha-csat-${Date.now()}`,
            status: 'PUBLISHED',
          },
        });

        questionA = await tx.formQuestion.create({
          data: {
            formId: formA.id,
            questionType: 'RATING',
            title: 'Rate your experience',
            orderIndex: 0,
            validationRules: { minRating: 1, maxRating: 5 },
          },
        });

        const respA = await tx.feedbackResponse.create({
          data: {
            companyId: tenantA.id,
            formId: formA.id,
            submissionToken: `tok_a_${Date.now()}`,
            isAnonymous: true,
          },
        });

        await tx.feedbackAnswer.create({
          data: {
            responseId: respA.id,
            questionId: questionA.id,
            questionTitle: 'Rate your experience',
            questionType: 'RATING',
            questionVersionSnapshot: 1,
            validationRulesSnapshot: { minRating: 1, maxRating: 5 },
            numberValue: 5,
          },
        });
      });

      // Seed form for Tenant B under Tenant B context
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantB.id}, true)`;
        formB = await tx.feedbackForm.create({
          data: {
            companyId: tenantB.id,
            title: 'Tenant Beta Feedback',
            slug: `beta-feedback-${Date.now()}`,
            status: 'PUBLISHED',
          },
        });

        const questionB = await tx.formQuestion.create({
          data: {
            formId: formB.id,
            questionType: 'MULTIPLE_CHOICE',
            title: 'Which channels do you use?',
            orderIndex: 0,
            options: {
              create: [
                { label: 'Email', value: 'email', orderIndex: 0 },
                { label: 'Slack', value: 'slack', orderIndex: 1 },
              ],
            },
          },
        });

        const respB = await tx.feedbackResponse.create({
          data: {
            companyId: tenantB.id,
            formId: formB.id,
            submissionToken: `tok_b_${Date.now()}`,
            isAnonymous: true,
          },
        });

        await tx.feedbackAnswer.create({
          data: {
            responseId: respB.id,
            questionId: questionB.id,
            questionTitle: 'Which channels do you use?',
            questionType: 'MULTIPLE_CHOICE',
            questionVersionSnapshot: 1,
            selectedOptions: [
              { label: 'Email', value: 'email' },
              { label: 'Slack', value: 'slack' },
            ],
            jsonValue: ['email', 'slack'],
          },
        });
      });
    });

    it('allows Tenant A to retrieve its own analytics with correct response counts', async () => {
      const overviewA = await analyticsService.getOverview(tenantA.id, {});
      expect(overviewA.totalResponses).toBe(1);
      expect(overviewA.publishedFormsCount).toBeGreaterThanOrEqual(1);
      expect(overviewA.averageRating).toBe(5);
    });

    it('allows Tenant B to retrieve its own analytics strictly isolated from Tenant A', async () => {
      const overviewB = await analyticsService.getOverview(tenantB.id, {});
      expect(overviewB.totalResponses).toBe(1);
      expect(overviewB.averageRating).toBeNull(); // Form B has no rating answers
    });

    it('allows Tenant A to retrieve its trends without seeing Tenant B response trends', async () => {
      const trendsA = await analyticsService.getTrends(tenantA.id, {});
      expect(trendsA.totalResponses).toBe(1);
      const trendsB = await analyticsService.getTrends(tenantB.id, {});
      expect(trendsB.totalResponses).toBe(1);
    });

    it('allows Tenant A to retrieve its ratings breakdown while Tenant B receives zero ratings', async () => {
      const ratingsA = await analyticsService.getRatings(tenantA.id, {});
      expect(ratingsA.totalRatings).toBe(1);
      expect(ratingsA.overallAverage).toBe(5);

      const ratingsB = await analyticsService.getRatings(tenantB.id, {});
      expect(ratingsB.totalRatings).toBe(0);
      expect(ratingsB.overallAverage).toBeNull();
    });

    it('allows Tenant A and Tenant B to retrieve their own PostgreSQL-aggregated question analytics strictly isolated', async () => {
      const qAnalyticsA = await analyticsService.getQuestionAnalytics(tenantA.id, formA.id, {
        formId: formA.id,
      });
      expect(qAnalyticsA.formId).toBe(formA.id);
      expect(qAnalyticsA.totalResponses).toBe(1);
      expect(qAnalyticsA.questions).toHaveLength(1);
      expect(qAnalyticsA.questions[0].ratingMetrics?.averageRating).toBe(5);

      const qAnalyticsB = await analyticsService.getQuestionAnalytics(tenantB.id, formB.id, {
        formId: formB.id,
      });
      expect(qAnalyticsB.formId).toBe(formB.id);
      expect(qAnalyticsB.totalResponses).toBe(1);
      expect(qAnalyticsB.questions).toHaveLength(1);
      expect(qAnalyticsB.questions[0].choiceMetrics?.options.find((o: any) => o.value === 'email')?.percentage).toBe(100);
      expect(qAnalyticsB.questions[0].choiceMetrics?.options.find((o: any) => o.value === 'slack')?.percentage).toBe(100);
    });

    it('prevents Tenant A from retrieving question analytics for Tenant B form', async () => {
      await expect(
        analyticsService.getQuestionAnalytics(tenantA.id, formB.id, { formId: formB.id })
      ).rejects.toThrow();
      await expect(
        analyticsService.getQuestionAnalytics(tenantB.id, formA.id, { formId: formA.id })
      ).rejects.toThrow();
    });

    it('isolates forms analytics so Tenant A never sees Tenant B forms in paginated directory', async () => {
      const formsA = await analyticsService.getFormsAnalytics(tenantA.id, {});
      const hasFormB = formsA.forms.some((f: any) => f.formId === formB.id);
      expect(hasFormB).toBe(false);

      const formsB = await analyticsService.getFormsAnalytics(tenantB.id, {});
      const hasFormA = formsB.forms.some((f: any) => f.formId === formA.id);
      expect(hasFormA).toBe(false);
    });

    it('fails closed when tenantId is missing or empty across all analytics operations', async () => {
      await expect(analyticsService.getOverview('', {})).rejects.toThrow();
      await expect(analyticsService.getTrends('', {})).rejects.toThrow();
      await expect(analyticsService.getRatings('', {})).rejects.toThrow();
      await expect(analyticsService.getQuestionAnalytics('', formA.id, { formId: formA.id })).rejects.toThrow();
      await expect(analyticsService.getFormsAnalytics('', {})).rejects.toThrow();
    });

    it('does not leak connection-pool tenant state across concurrent analytics transactions', async () => {
      const [resA, resB] = await Promise.all([
        analyticsService.getOverview(tenantA.id, {}),
        analyticsService.getOverview(tenantB.id, {}),
      ]);
      expect(resA.totalResponses).toBe(1);
      expect(resA.averageRating).toBe(5);
      expect(resB.totalResponses).toBe(1);
      expect(resB.averageRating).toBeNull();
    });

    it('handles malformed JSONB arrays, non-numeric rating rules, NaN scores, and same-type version isolation in live PostgreSQL', async () => {
      let pgForm: any;
      let qRating: any;
      let qMc: any;
      let qChoice: any;

      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantA.id}, true)`;
        pgForm = await tx.feedbackForm.create({
          data: {
            companyId: tenantA.id,
            title: 'Live PG Hardening Form',
            slug: `live-pg-hardening-${Date.now()}`,
            status: 'PUBLISHED',
          },
        });

        qRating = await tx.formQuestion.create({
          data: {
            formId: pgForm.id,
            questionType: 'RATING',
            title: 'Versioned Rating',
            orderIndex: 0,
            version: 2,
            validationRules: { minRating: 0, maxRating: 10 },
          },
        });

        qMc = await tx.formQuestion.create({
          data: {
            formId: pgForm.id,
            questionType: 'MULTIPLE_CHOICE',
            title: 'Malformed JSONB MultiChoice',
            orderIndex: 1,
            version: 1,
            options: {
              create: [{ label: 'Valid Opt', value: 'valid_opt', orderIndex: 0 }],
            },
          },
        });

        qChoice = await tx.formQuestion.create({
          data: {
            formId: pgForm.id,
            questionType: 'SINGLE_CHOICE',
            title: 'Versioned Choice',
            orderIndex: 2,
            version: 2,
            options: {
              create: [{ label: 'New Opt', value: 'new_opt', orderIndex: 0 }],
            },
          },
        });

        // 1. Version 1 rating (1-5) + Version 2 valid rating (0-10) + malformed rating rules/scores
        const r1 = await tx.feedbackResponse.create({
          data: { companyId: tenantA.id, formId: pgForm.id, submissionToken: `pg_r1_${Date.now()}` },
        });
        await tx.feedbackAnswer.create({
          data: {
            responseId: r1.id,
            questionId: qRating.id,
            questionType: 'RATING',
            questionVersionSnapshot: 1,
            validationRulesSnapshot: { minRating: 1, maxRating: 5 },
            numberValue: 4,
          },
        });
        // Case 1: selectedOptions is object while jsonValue has valid array
        await tx.feedbackAnswer.create({
          data: {
            responseId: r1.id,
            questionId: qMc.id,
            questionType: 'MULTIPLE_CHOICE',
            questionVersionSnapshot: 1,
            selectedOptions: { invalid: true } as any,
            jsonValue: ['valid_opt'],
          },
        });
        // Historical choice v1 with deleted option
        await tx.feedbackAnswer.create({
          data: {
            responseId: r1.id,
            questionId: qChoice.id,
            questionType: 'SINGLE_CHOICE',
            questionVersionSnapshot: 1,
            selectedOptionValue: 'deleted_v1_opt',
            selectedOptionLabel: 'Deleted V1',
          },
        });

        const r2 = await tx.feedbackResponse.create({
          data: { companyId: tenantA.id, formId: pgForm.id, submissionToken: `pg_r2_${Date.now()}` },
        });
        await tx.feedbackAnswer.create({
          data: {
            responseId: r2.id,
            questionId: qRating.id,
            questionType: 'RATING',
            questionVersionSnapshot: 2,
            validationRulesSnapshot: { minRating: 0, maxRating: 10 },
            numberValue: 9,
          },
        });
        // Case 2: selectedOptions is scalar string
        await tx.feedbackAnswer.create({
          data: {
            responseId: r2.id,
            questionId: qMc.id,
            questionType: 'MULTIPLE_CHOICE',
            questionVersionSnapshot: 1,
            selectedOptions: 'scalar-string' as any,
          },
        });
        await tx.feedbackAnswer.create({
          data: {
            responseId: r2.id,
            questionId: qChoice.id,
            questionType: 'SINGLE_CHOICE',
            questionVersionSnapshot: 2,
            selectedOptionValue: 'new_opt',
            selectedOptionLabel: 'New Opt',
          },
        });

        // Malformed rating cases (Cases 6, 7, 8) & malformed JSONB cases (Cases 3, 4, 5)
        const r3 = await tx.feedbackResponse.create({
          data: { companyId: tenantA.id, formId: pgForm.id, submissionToken: `pg_r3_${Date.now()}` },
        });
        await tx.feedbackAnswer.create({
          data: {
            responseId: r3.id,
            questionId: qRating.id,
            questionType: 'RATING',
            questionVersionSnapshot: 2,
            validationRulesSnapshot: { minRating: 'not-a-number', maxRating: 10 } as any,
            numberValue: 8,
          },
        });
        // Case 3: selectedOptions is JSON null; Case 5: jsonValue is object
        await tx.feedbackAnswer.create({
          data: {
            responseId: r3.id,
            questionId: qMc.id,
            questionType: 'MULTIPLE_CHOICE',
            questionVersionSnapshot: 1,
            selectedOptions: Prisma.JsonNull,
            jsonValue: { bad: 'obj' } as any,
          },
        });

        const r4 = await tx.feedbackResponse.create({
          data: { companyId: tenantA.id, formId: pgForm.id, submissionToken: `pg_r4_${Date.now()}` },
        });
        // Case 7: invalid maxRating
        await tx.feedbackAnswer.create({
          data: {
            responseId: r4.id,
            questionId: qRating.id,
            questionType: 'RATING',
            questionVersionSnapshot: 2,
            validationRulesSnapshot: { minRating: 0, maxRating: 'invalid-max' } as any,
            numberValue: 7,
          },
        });
        // Case 4: selectedOptions is array containing null, numbers, invalid objects
        await tx.feedbackAnswer.create({
          data: {
            responseId: r4.id,
            questionId: qMc.id,
            questionType: 'MULTIPLE_CHOICE',
            questionVersionSnapshot: 1,
            selectedOptions: [null, 42, { foo: 'bar' }] as any,
          },
        });

        const r5 = await tx.feedbackResponse.create({
          data: { companyId: tenantA.id, formId: pgForm.id, submissionToken: `pg_r5_${Date.now()}` },
        });
        // Case 8: PostgreSQL 'NaN'::float8 rating score
        await tx.$executeRaw`
          INSERT INTO "FeedbackAnswer" ("id", "responseId", "questionId", "questionType", "questionVersionSnapshot", "validationRulesSnapshot", "numberValue")
          VALUES (gen_random_uuid(), ${r5.id}::uuid, ${qRating.id}::uuid, 'RATING', 2, '{"minRating":0,"maxRating":10}'::jsonb, 'NaN'::float8)
        `;
      });

      const res = await analyticsService.getQuestionAnalytics(tenantA.id, pgForm.id, {
        formId: pgForm.id,
      });

      const rateItem = res.questions.find((q: any) => q.questionId === qRating.id);
      expect(rateItem.totalAnswers).toBe(1); // Only r2 (v2 valid 9)
      expect(rateItem.ratingMetrics.averageRating).toBe(9);
      expect(rateItem.versions).toHaveLength(2);

      const mcItem = res.questions.find((q: any) => q.questionId === qMc.id);
      expect(mcItem.totalAnswers).toBe(1); // Only r1 recovered via jsonValue fallback
      expect(mcItem.choiceMetrics.options.find((o: any) => o.value === 'valid_opt')?.count).toBe(1);

      const choiceItem = res.questions.find((q: any) => q.questionId === qChoice.id);
      expect(choiceItem.totalAnswers).toBe(1); // Only r2 (v2)
      expect(choiceItem.choiceMetrics.options.find((o: any) => o.value === 'deleted_v1_opt')).toBeUndefined();
    });

    it('isolates Response Explorer listing, detail lookup, and CSV export strictly per tenant via RLS', async () => {
      const { ResponsesService } = await import('../../responses/responses.service');
      const { PrismaService } = await import('../../prisma/prisma.service');
      const apiPrisma = new PrismaService();
      (apiPrisma as any).isInMemory = false;
      const responsesService = new ResponsesService(apiPrisma);

      const listA = await responsesService.listResponses(tenantA.id, { page: 1, limit: 20 });
      const listB = await responsesService.listResponses(tenantB.id, { page: 1, limit: 20 });

      expect(listA.pagination.totalItems).toBeGreaterThan(0);
      expect(listA.responses.every((r: any) => r.submissionToken)).toBe(true);

      const firstA = listA.responses[0];
      if (firstA) {
        // Cross-tenant detail lookup must be rejected even if ID is known
        await expect(
          responsesService.getResponseDetail(tenantB.id, firstA.id)
        ).rejects.toThrow();

        const chunksB: string[] = [];
        const exportB = await responsesService.buildResponsesCsv(
          tenantB.id,
          {},
          { onChunk: (c) => chunksB.push(c) }
        );
        expect(exportB.rowCount).toBe(listB.pagination.totalItems);
        expect(chunksB.join('')).not.toContain(firstA.id);
      }
    });
  });
});
