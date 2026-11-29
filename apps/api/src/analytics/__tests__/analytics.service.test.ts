import { describe, it, expect, beforeEach, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@feedbackhub/database';
import { AnalyticsService } from '../analytics.service';
import { PrismaService } from '../../prisma/prisma.service';
import { FormsService } from '../../forms/forms.service';
import { RateLimiterService } from '../../auth/rate-limiter.service';

describe('AnalyticsService', () => {
  let service: AnalyticsService;
  let prisma: PrismaService;
  let formsService: FormsService;
  let rateLimiter: RateLimiterService;

  const tenantA = 'c0000001-1111-2222-3333-444455556666';
  const tenantB = 'c0000002-1111-2222-3333-444455556666';

  const formA1Id = 'a0000001-1111-2222-3333-444455556666';
  const formA2Id = 'a0000002-1111-2222-3333-444455556666';
  const formMixedScaleId = 'a0000003-1111-2222-3333-444455556666';
  const formB1Id = 'b0000001-1111-2222-3333-444455556666';

  const qTextId = 'e0000001-1111-2222-3333-444455556666';
  const qRating5Id = 'e0000002-1111-2222-3333-444455556666';
  const qSingleChoiceId = 'e0000003-1111-2222-3333-444455556666';
  const qMultiChoiceId = 'e0000004-1111-2222-3333-444455556666';
  const qYesNoId = 'e0000005-1111-2222-3333-444455556666';
  const qRating10Id = 'e0000006-1111-2222-3333-444455556666';
  const qMixed5Id = 'e0000007-1111-2222-3333-444455556666';
  const qMixed10Id = 'e0000008-1111-2222-3333-444455556666';

  beforeEach(async () => {
    prisma = new PrismaService();
    prisma.isInMemory = true;
    prisma.resetMemoryStore();

    service = new AnalyticsService(prisma);
    rateLimiter = new RateLimiterService();
    formsService = new FormsService(prisma, rateLimiter);

    // 1. Seed Companies
    await prisma.company.create({
      data: {
        id: tenantA,
        name: 'Acme Corp',
        slug: 'acme',
        status: 'ACTIVE',
        isActive: true,
      },
    });

    await prisma.company.create({
      data: {
        id: tenantB,
        name: 'Beta LLC',
        slug: 'beta',
        status: 'ACTIVE',
        isActive: true,
      },
    });

    // 2. Seed Forms for Tenant A
    // Form A1: Standard CSAT (Scale 1-5 rating, text, choice, yes/no)
    await prisma.feedbackForm.create({
      data: {
        id: formA1Id,
        companyId: tenantA,
        title: 'Customer Satisfaction Survey',
        internalName: 'CSAT Form',
        slug: 'acme-csat',
        status: 'PUBLISHED',
        publishedAt: new Date('2026-01-01T00:00:00.000Z'),
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        questions: {
          create: [
            {
              id: qTextId,
              questionType: 'SHORT_TEXT',
              title: 'What did you like the most?',
              isRequired: true,
              orderIndex: 0,
            },
            {
              id: qRating5Id,
              questionType: 'RATING',
              title: 'Overall satisfaction',
              isRequired: true,
              orderIndex: 1,
              validationRules: { minRating: 1, maxRating: 5 },
            },
            {
              id: qSingleChoiceId,
              questionType: 'SINGLE_CHOICE',
              title: 'Favorite color',
              isRequired: false,
              orderIndex: 2,
              options: {
                create: [
                  { label: 'Red', value: 'red', orderIndex: 0 },
                  { label: 'Blue', value: 'blue', orderIndex: 1 },
                ],
              },
            },
            {
              id: qMultiChoiceId,
              questionType: 'MULTIPLE_CHOICE',
              title: 'Which features do you use?',
              isRequired: false,
              orderIndex: 3,
              options: {
                create: [
                  { label: 'Feature A', value: 'feat_a', orderIndex: 0 },
                  { label: 'Feature B', value: 'feat_b', orderIndex: 1 },
                  { label: 'Feature C', value: 'feat_c', orderIndex: 2 },
                ],
              },
            },
            {
              id: qYesNoId,
              questionType: 'YES_NO',
              title: 'Would you recommend us?',
              isRequired: true,
              orderIndex: 4,
            },
          ],
        },
      },
    });

    // Form A2: 0-10 scale rating
    await prisma.feedbackForm.create({
      data: {
        id: formA2Id,
        companyId: tenantA,
        title: 'NPS Score Survey',
        internalName: 'NPS 2026',
        slug: 'acme-nps',
        status: 'PUBLISHED',
        publishedAt: new Date('2026-01-02T00:00:00.000Z'),
        createdAt: new Date('2026-01-02T00:00:00.000Z'),
        updatedAt: new Date('2026-01-02T00:00:00.000Z'),
        questions: {
          create: [
            {
              id: qRating10Id,
              questionType: 'RATING',
              title: 'How likely are you to recommend us? (0-10)',
              isRequired: true,
              orderIndex: 0,
              validationRules: { minRating: 0, maxRating: 10 },
            },
          ],
        },
      },
    });

    // Form A3: Form containing multiple incompatible scales on the same form
    await prisma.feedbackForm.create({
      data: {
        id: formMixedScaleId,
        companyId: tenantA,
        title: 'Mixed Scales Evaluation',
        internalName: 'Mixed Form',
        slug: 'acme-mixed',
        status: 'DRAFT',
        createdAt: new Date('2026-01-03T00:00:00.000Z'),
        updatedAt: new Date('2026-01-03T00:00:00.000Z'),
        questions: {
          create: [
            {
              id: qMixed5Id,
              questionType: 'RATING',
              title: 'Rating 1-5',
              orderIndex: 0,
              validationRules: { minRating: 1, maxRating: 5 },
            },
            {
              id: qMixed10Id,
              questionType: 'RATING',
              title: 'Rating 0-10',
              orderIndex: 1,
              validationRules: { minRating: 0, maxRating: 10 },
            },
          ],
        },
      },
    });

    // Form B1: Tenant B form
    await prisma.feedbackForm.create({
      data: {
        id: formB1Id,
        companyId: tenantB,
        title: 'Beta Feedback Form',
        internalName: 'Beta Private',
        slug: 'beta-feedback',
        status: 'PUBLISHED',
        publishedAt: new Date('2026-01-01T00:00:00.000Z'),
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    });

    // 3. Seed Responses
    // Response 1 for Form A1: Jan 10, 2026
    await prisma.feedbackResponse.create({
      data: {
        id: 'resp-1',
        companyId: tenantA,
        formId: formA1Id,
        submissionToken: 'sub_tok_1',
        isAnonymous: true,
        submittedAt: new Date('2026-01-10T12:00:00.000Z'),
        answers: {
          create: [
            {
              questionId: qTextId,
              questionTitle: 'What did you like the most?',
              questionType: 'SHORT_TEXT',
              textValue: 'Great customer service!',
            },
            {
              questionId: qRating5Id,
              questionTitle: 'Legacy Question Title V1',
              questionType: 'RATING',
              numberValue: 5,
            },
            {
              questionId: qSingleChoiceId,
              questionType: 'SINGLE_CHOICE',
              selectedOptionLabel: 'Legacy Red Label',
              selectedOptionValue: 'red',
              textValue: 'red',
            },
            {
              questionId: qMultiChoiceId,
              questionType: 'MULTIPLE_CHOICE',
              selectedOptions: [
                { label: 'Feature A', value: 'feat_a' },
                { label: 'Feature B', value: 'feat_b' },
              ],
            },
            {
              questionId: qYesNoId,
              questionType: 'YES_NO',
              booleanValue: true,
            },
          ],
        },
      },
    });

    // Response 2 for Form A1: Jan 12, 2026 (includes a historical removed option and duplicate answer row)
    await prisma.feedbackResponse.create({
      data: {
        id: 'resp-2',
        companyId: tenantA,
        formId: formA1Id,
        submissionToken: 'sub_tok_2',
        isAnonymous: true,
        submittedAt: new Date('2026-01-12T14:00:00.000Z'),
        answers: {
          create: [
            {
              questionId: qTextId,
              questionTitle: 'What did you like the most?',
              questionType: 'SHORT_TEXT',
              textValue: 'Clean interface.',
            },
            {
              questionId: qRating5Id,
              questionTitle: 'Overall satisfaction',
              questionType: 'RATING',
              numberValue: 3,
            },
            {
              questionId: qSingleChoiceId,
              questionType: 'SINGLE_CHOICE',
              selectedOptionLabel: 'Historical Sunset Red',
              selectedOptionValue: 'red',
              textValue: 'red',
            },
            {
              questionId: qMultiChoiceId,
              questionType: 'MULTIPLE_CHOICE',
              selectedOptions: [
                { label: 'Feature A', value: 'feat_a' },
                { label: 'Removed Feature X', value: 'feat_x' },
              ],
            },
            {
              questionId: qYesNoId,
              questionType: 'YES_NO',
              booleanValue: false,
            },
          ],
        },
      },
    });

    // Response 3 for Form A2: Jan 15, 2026 (0-10 scale)
    await prisma.feedbackResponse.create({
      data: {
        id: 'resp-3',
        companyId: tenantA,
        formId: formA2Id,
        submissionToken: 'sub_tok_3',
        isAnonymous: true,
        submittedAt: new Date('2026-01-15T10:00:00.000Z'),
        answers: {
          create: [
            {
              questionId: qRating10Id,
              questionType: 'RATING',
              numberValue: 9,
            },
          ],
        },
      },
    });

    // Response 4: Prior period response for Form A1 (Dec 25, 2025)
    await prisma.feedbackResponse.create({
      data: {
        id: 'resp-prior',
        companyId: tenantA,
        formId: formA1Id,
        submissionToken: 'sub_tok_prior',
        isAnonymous: true,
        submittedAt: new Date('2025-12-25T10:00:00.000Z'),
        answers: {
          create: [
            {
              questionId: qRating5Id,
              questionType: 'RATING',
              numberValue: 4,
            },
          ],
        },
      },
    });

    // Response 5 for Tenant B
    await prisma.feedbackResponse.create({
      data: {
        id: 'resp-b1',
        companyId: tenantB,
        formId: formB1Id,
        submissionToken: 'sub_tok_b1',
        isAnonymous: true,
        submittedAt: new Date('2026-01-10T10:00:00.000Z'),
      },
    });
  });

  describe('1. Tenant RLS Transaction Context Enforcement', () => {
    it('executes getOverview inside withTenantContext with the validated companyId', async () => {
      const orig = prisma.withTenantContext.bind(prisma);
      const spy = vi.spyOn(prisma, 'withTenantContext').mockImplementation((...args) => orig(...args));
      const res = await service.getOverview(tenantA, {});
      expect(spy).toHaveBeenCalledWith(tenantA, undefined, expect.any(Function));
      expect(res.totalResponses).toBe(4);
    });

    it('executes getTrends inside withTenantContext with the validated companyId', async () => {
      const orig = prisma.withTenantContext.bind(prisma);
      const spy = vi.spyOn(prisma, 'withTenantContext').mockImplementation((...args) => orig(...args));
      await service.getTrends(tenantA, {});
      expect(spy).toHaveBeenCalledWith(tenantA, undefined, expect.any(Function));
    });

    it('executes getRatings inside withTenantContext with the validated companyId', async () => {
      const orig = prisma.withTenantContext.bind(prisma);
      const spy = vi.spyOn(prisma, 'withTenantContext').mockImplementation((...args) => orig(...args));
      await service.getRatings(tenantA, {});
      expect(spy).toHaveBeenCalledWith(tenantA, undefined, expect.any(Function));
    });

    it('executes getQuestionAnalytics inside withTenantContext with the validated companyId', async () => {
      const orig = prisma.withTenantContext.bind(prisma);
      const spy = vi.spyOn(prisma, 'withTenantContext').mockImplementation((...args) => orig(...args));
      await service.getQuestionAnalytics(tenantA, formA1Id, { formId: formA1Id });
      expect(spy).toHaveBeenCalledWith(tenantA, undefined, expect.any(Function));
    });

    it('executes getFormsAnalytics inside withTenantContext with the validated companyId', async () => {
      const orig = prisma.withTenantContext.bind(prisma);
      const spy = vi.spyOn(prisma, 'withTenantContext').mockImplementation((...args) => orig(...args));
      await service.getFormsAnalytics(tenantA, {});
      expect(spy).toHaveBeenCalledWith(tenantA, undefined, expect.any(Function));
    });
  });

  describe('2. Rating Scale Correctness & Isolation', () => {
    it('does NOT combine incompatible scales (1-5 and 0-10) in overview; returns null averageRating and scale breakdowns', async () => {
      const res = await service.getOverview(tenantA, {
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      });

      expect(res.filteredResponses).toBe(3);
      // Form A1 has 1-5 ratings (scores 5 and 3) and Form A2 has 0-10 rating (score 9)
      // Incompatible scales must NEVER be averaged into 5.67!
      expect(res.averageRating).toBeNull();
      expect(res.ratingScale).toBeNull();
      expect(res.ratingScales).toBeDefined();
      expect(res.ratingScales).toHaveLength(2);

      const scale5 = res.ratingScales?.find((s) => s.maxRating === 5);
      expect(scale5?.averageRating).toBe(4.0);
      expect(scale5?.count).toBe(2);

      const scale10 = res.ratingScales?.find((s) => s.maxRating === 10);
      expect(scale10?.averageRating).toBe(9.0);
      expect(scale10?.count).toBe(1);

      expect(res.ratingResponsesCount).toBe(3);
    });

    it('returns an unambiguous averageRating and ratingScale when exactly one rating scale is present', async () => {
      const res = await service.getOverview(tenantA, {
        formId: formA1Id,
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      });

      expect(res.averageRating).toBe(4.0);
      expect(res.ratingScale).toEqual({ minRating: 1, maxRating: 5 });
      expect(res.ratingResponsesCount).toBe(2);
    });

    it('returns null overallAverage and empty distribution in ratings endpoint when multiple scales exist', async () => {
      const res = await service.getRatings(tenantA, {
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      });

      expect(res.totalRatings).toBe(3);
      expect(res.overallAverage).toBeNull();
      expect(res.distribution).toEqual([]);
      expect(res.scales).toHaveLength(2);
    });

    it('returns null averageRating on forms containing multiple rating questions on different scales', async () => {
      // Seed a response to the mixed-scale form
      await prisma.feedbackResponse.create({
        data: {
          id: 'resp-mixed',
          companyId: tenantA,
          formId: formMixedScaleId,
          submissionToken: 'sub_tok_mixed',
          isAnonymous: true,
          submittedAt: new Date('2026-01-10T12:00:00.000Z'),
          answers: {
            create: [
              {
                questionId: qMixed5Id,
                questionType: 'RATING',
                numberValue: 4,
              },
              {
                questionId: qMixed10Id,
                questionType: 'RATING',
                numberValue: 8,
              },
            ],
          },
        },
      });

      const res = await service.getFormsAnalytics(tenantA, {
        search: 'Mixed',
      });

      expect(res.forms).toHaveLength(1);
      expect(res.forms[0].formId).toBe(formMixedScaleId);
      // Because this form has ratings on both 1-5 and 0-10 scales, averageRating must be null!
      expect(res.forms[0].averageRating).toBeNull();
      expect(res.forms[0].ratingScale).toBeNull();
    });

    it('discards invalid, non-finite, and out-of-range rating numbers without rounding them into buckets', async () => {
      await prisma.feedbackResponse.create({
        data: {
          id: 'resp-invalid',
          companyId: tenantA,
          formId: formA1Id,
          submissionToken: 'sub_tok_invalid',
          isAnonymous: true,
          submittedAt: new Date('2026-01-11T12:00:00.000Z'),
          answers: {
            create: [
              {
                questionId: qRating5Id,
                questionType: 'RATING',
                numberValue: 99, // Outside 1-5 scale
              },
              {
                questionId: qRating5Id,
                questionType: 'RATING',
                numberValue: -2, // Below minRating
              },
              {
                questionId: qRating5Id,
                questionType: 'RATING',
                numberValue: NaN, // Not finite
              },
            ],
          },
        },
      });

      const res = await service.getQuestionAnalytics(tenantA, formA1Id, {
        formId: formA1Id,
        startDate: '2026-01-11',
        endDate: '2026-01-11',
      });

      const ratingQ = res.questions.find((q) => q.questionId === qRating5Id);
      expect(ratingQ?.ratingMetrics?.averageRating).toBe(0);
      expect(ratingQ?.totalAnswers).toBe(0); // Invalid answers do not count as valid answered respondents
    });
  });

  describe('3. Historical Question and Option Snapshots', () => {
    it('preserves historical question titles when title was changed', async () => {
      const res = await service.getQuestionAnalytics(tenantA, formA1Id, {
        formId: formA1Id,
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      });

      const ratingQ = res.questions.find((q) => q.questionId === qRating5Id);
      expect(ratingQ).toBeDefined();
      expect(ratingQ?.questionTitle).toBe('Overall satisfaction');
      // Response 1 recorded historical question title 'Legacy Question Title V1'
      expect(ratingQ?.historicalTitles).toContain('Legacy Question Title V1');
    });

    it('preserves historical option labels and tracks historicalLabels for renamed options', async () => {
      const res = await service.getQuestionAnalytics(tenantA, formA1Id, {
        formId: formA1Id,
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      });

      const singleQ = res.questions.find((q) => q.questionId === qSingleChoiceId);
      expect(singleQ).toBeDefined();
      const redOpt = singleQ?.choiceMetrics?.options.find((o) => o.value === 'red');
      expect(redOpt).toBeDefined();
      expect(redOpt?.count).toBe(2);
      expect(redOpt?.historicalLabels).toContain('Legacy Red Label');
      expect(redOpt?.historicalLabels).toContain('Historical Sunset Red');
    });

    it('preserves and exposes historical options that were removed from question definition', async () => {
      const res = await service.getQuestionAnalytics(tenantA, formA1Id, {
        formId: formA1Id,
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      });

      const multiQ = res.questions.find((q) => q.questionId === qMultiChoiceId);
      expect(multiQ).toBeDefined();
      // 'feat_x' was selected in Response 2 but is not in Form A1's current question definition
      const removedOpt = multiQ?.choiceMetrics?.options.find((o) => o.value === 'feat_x');
      expect(removedOpt).toBeDefined();
      expect(removedOpt?.label).toBe('Removed Feature X');
      expect(removedOpt?.count).toBe(1);
    });
  });

  describe('4. Respondent-Based Question Percentages', () => {
    it('uses distinct answered respondents as denominator; allows multiple-choice percentages to sum > 100%', async () => {
      const res = await service.getQuestionAnalytics(tenantA, formA1Id, {
        formId: formA1Id,
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      });

      const multiQ = res.questions.find((q) => q.questionId === qMultiChoiceId);
      expect(multiQ).toBeDefined();
      expect(multiQ?.totalAnswers).toBe(2); // 2 distinct respondents answered this question

      const featA = multiQ?.choiceMetrics?.options.find((o) => o.value === 'feat_a');
      expect(featA?.count).toBe(2);
      expect(featA?.percentage).toBe(100); // 2 / 2 respondents = 100%

      const featB = multiQ?.choiceMetrics?.options.find((o) => o.value === 'feat_b');
      expect(featB?.count).toBe(1);
      expect(featB?.percentage).toBe(50); // 1 / 2 respondents = 50%

      const featX = multiQ?.choiceMetrics?.options.find((o) => o.value === 'feat_x');
      expect(featX?.count).toBe(1);
      expect(featX?.percentage).toBe(50); // 1 / 2 respondents = 50%

      // Total sum of percentages is 100 + 50 + 50 = 200%
      const totalPct = (featA?.percentage || 0) + (featB?.percentage || 0) + (featX?.percentage || 0);
      expect(totalPct).toBeGreaterThan(100);
    });

    it('does not let duplicate answer rows for the same response inflate counts', async () => {
      // Seed response with duplicate answer rows for the same question
      await prisma.feedbackResponse.create({
        data: {
          id: 'resp-dup',
          companyId: tenantA,
          formId: formA1Id,
          submissionToken: 'sub_tok_dup',
          isAnonymous: true,
          submittedAt: new Date('2026-01-14T10:00:00.000Z'),
          answers: {
            create: [
              {
                questionId: qSingleChoiceId,
                selectedOptionValue: 'blue',
                textValue: 'blue',
              },
              {
                questionId: qSingleChoiceId, // Duplicate answer row
                selectedOptionValue: 'blue',
                textValue: 'blue',
              },
            ],
          },
        },
      });

      const res = await service.getQuestionAnalytics(tenantA, formA1Id, {
        formId: formA1Id,
        startDate: '2026-01-14',
        endDate: '2026-01-14',
      });

      const singleQ = res.questions.find((q) => q.questionId === qSingleChoiceId);
      expect(singleQ?.totalAnswers).toBe(1); // Exactly 1 distinct respondent
      const blueOpt = singleQ?.choiceMetrics?.options.find((o) => o.value === 'blue');
      expect(blueOpt?.count).toBe(1); // Counted once, not twice
    });

    it('calculates yes/no percentages using valid yes/no respondents', async () => {
      const res = await service.getQuestionAnalytics(tenantA, formA1Id, {
        formId: formA1Id,
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      });

      const yesNoQ = res.questions.find((q) => q.questionId === qYesNoId);
      expect(yesNoQ?.yesNoMetrics?.yesCount).toBe(1);
      expect(yesNoQ?.yesNoMetrics?.noCount).toBe(1);
      expect(yesNoQ?.yesNoMetrics?.yesPercentage).toBe(50);
      expect(yesNoQ?.yesNoMetrics?.noPercentage).toBe(50);
    });
  });

  describe('5. Strict Calendar Date Validation and Window Semantics', () => {
    it('accepts valid calendar dates and leap days', async () => {
      const res = await service.getOverview(tenantA, {
        startDate: '2024-02-29',
        endDate: '2024-03-01',
      });
      expect(res).toBeDefined();
    });

    it('rejects invalid leap year dates like 2023-02-29', async () => {
      await expect(
        service.getOverview(tenantA, { startDate: '2023-02-29' })
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects impossible calendar dates like 2026-04-31 and 2026-13-01', async () => {
      await expect(
        service.getOverview(tenantA, { startDate: '2026-04-31' })
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.getOverview(tenantA, { startDate: '2026-13-01' })
      ).rejects.toThrow(BadRequestException);
    });

    it('preserves inclusive end-date behavior for YYYY-MM-DD format up to 23:59:59.999Z', async () => {
      // Seed response late on Jan 12 (23:30 UTC)
      await prisma.feedbackResponse.create({
        data: {
          id: 'resp-late',
          companyId: tenantA,
          formId: formA1Id,
          submissionToken: 'sub_tok_late',
          isAnonymous: true,
          submittedAt: new Date('2026-01-12T23:30:00.000Z'),
        },
      });

      const res = await service.getOverview(tenantA, {
        startDate: '2026-01-12',
        endDate: '2026-01-12',
      });

      expect(res.filteredResponses).toBe(2); // 14:00 UTC and 23:30 UTC are both included
    });

    it('computes previous period with the exact same effective duration', async () => {
      const res = await service.getOverview(tenantA, {
        startDate: '2026-01-10T00:00:00.000Z',
        endDate: '2026-01-20T00:00:00.000Z',
      });

      const currentDuration =
        new Date('2026-01-20T00:00:00.000Z').getTime() -
        new Date('2026-01-10T00:00:00.000Z').getTime();

      const prevStart = new Date(res.previousPeriod.startDate).getTime();
      const prevEnd = new Date(res.previousPeriod.endDate).getTime();
      const prevDuration = prevEnd - prevStart;

      expect(prevDuration).toBe(currentDuration);
    });
  });

  describe('6. Monthly Trend Bucket Generation & Regressions', () => {
    it('does not skip February when range starts on January 31', async () => {
      const res = await service.getTrends(tenantA, {
        startDate: '2026-01-31',
        endDate: '2026-03-15',
        interval: 'month',
      });

      expect(res.interval).toBe('month');
      const bucketDates = res.buckets.map((b) => b.date);
      expect(bucketDates).toContain('2026-01-01');
      expect(bucketDates).toContain('2026-02-01'); // Must NOT be skipped due to Jan 31 rollover
      expect(bucketDates).toContain('2026-03-01');
    });

    it('correctly handles monthly trend ranges starting on March 30 and crossing year boundaries', async () => {
      const res = await service.getTrends(tenantA, {
        startDate: '2025-11-30',
        endDate: '2026-02-15',
        interval: 'month',
      });

      const bucketDates = res.buckets.map((b) => b.date);
      expect(bucketDates).toEqual(['2025-11-01', '2025-12-01', '2026-01-01', '2026-02-01']);
    });
  });

  describe('7. Forms Analytics Database Pagination & Multi-tenancy', () => {
    it('paginates forms with deterministic ordering and secondary tie-breaker', async () => {
      const resPage1 = await service.getFormsAnalytics(tenantA, {
        page: 1,
        limit: 2,
        sortBy: 'title',
        sortOrder: 'asc',
      });

      expect(resPage1.forms).toHaveLength(2);
      expect(resPage1.pagination.totalItems).toBe(3);
      expect(resPage1.pagination.totalPages).toBe(2);

      const resPage2 = await service.getFormsAnalytics(tenantA, {
        page: 2,
        limit: 2,
        sortBy: 'title',
        sortOrder: 'asc',
      });

      expect(resPage2.forms).toHaveLength(1);
      // Verify no overlap between page 1 and page 2
      const page1Ids = resPage1.forms.map((f) => f.formId);
      expect(page1Ids).not.toContain(resPage2.forms[0].formId);
    });

    it('strictly isolates tenant forms so Tenant A cannot see Tenant B forms', async () => {
      const res = await service.getFormsAnalytics(tenantA, {});
      const hasTenantBForm = res.forms.some((f) => f.formId === formB1Id);
      expect(hasTenantBForm).toBe(false);
    });
  });

  describe('8. Historical Question Versioning & Scale Evolution', () => {
    it('isolates 1-5 and 0-10 rating answers on the same question when question scale is changed over time', async () => {
      const evolvingFormId = 'f0000001-9999-8888-7777-666655554444';
      const evolvingQId = 'q0000001-9999-8888-7777-666655554444';

      await prisma.feedbackForm.create({
        data: {
          id: evolvingFormId,
          companyId: tenantA,
          title: 'Evolving Question Form',
          slug: 'evolving-question-form',
          status: 'PUBLISHED',
          questions: {
            create: [
              {
                id: evolvingQId,
                questionType: 'RATING',
                title: 'Customer Satisfaction Score',
                validationRules: { minRating: 0, maxRating: 10 },
                version: 2, // Changed from version 1 (1-5) to version 2 (0-10)
              },
            ],
          },
        },
      });

      // Submit answer 1 under Version 1 (1-5 scale)
      await prisma.feedbackResponse.create({
        data: {
          id: 'r-evolve-1111-2222-3333-444455556666',
          companyId: tenantA,
          formId: evolvingFormId,
          submissionToken: 'sub_evolve_1',
          submittedAt: new Date('2026-03-01T10:00:00.000Z'),
          answers: {
            create: [
              {
                questionId: evolvingQId,
                questionTitle: 'Customer Satisfaction Score (v1)',
                questionType: 'RATING',
                questionVersionSnapshot: 1,
                validationRulesSnapshot: { minRating: 1, maxRating: 5 },
                numberValue: 5,
              },
            ],
          },
        },
      });

      // Submit answer 2 under Version 2 (0-10 scale)
      await prisma.feedbackResponse.create({
        data: {
          id: 'r-evolve-2222-2222-3333-444455556666',
          companyId: tenantA,
          formId: evolvingFormId,
          submissionToken: 'sub_evolve_2',
          submittedAt: new Date('2026-03-02T10:00:00.000Z'),
          answers: {
            create: [
              {
                questionId: evolvingQId,
                questionTitle: 'Customer Satisfaction Score',
                questionType: 'RATING',
                questionVersionSnapshot: 2,
                validationRulesSnapshot: { minRating: 0, maxRating: 10 },
                numberValue: 10,
              },
            ],
          },
        },
      });

      // Also submit legacy answer without snapshot (unverified)
      await prisma.feedbackResponse.create({
        data: {
          id: 'r-evolve-3333-2222-3333-444455556666',
          companyId: tenantA,
          formId: evolvingFormId,
          submissionToken: 'sub_evolve_3',
          submittedAt: new Date('2026-03-03T10:00:00.000Z'),
          answers: {
            create: [
              {
                questionId: evolvingQId,
                questionTitle: 'Legacy Answer',
                questionType: 'RATING',
                questionVersionSnapshot: null,
                validationRulesSnapshot: Prisma.JsonNull,
                numberValue: 3,
              },
            ],
          },
        },
      });

      // 1. Overview check
      const overview = await service.getOverview(tenantA, {
        formId: evolvingFormId,
        startDate: '2026-03-01',
        endDate: '2026-03-05',
      });
      // Incompatible scales -> averageRating must be null
      expect(overview.averageRating).toBeNull();
      expect(overview.ratingScales).toHaveLength(2);
      const scale5 = overview.ratingScales?.find((s) => s.maxRating === 5);
      const scale10 = overview.ratingScales?.find((s) => s.maxRating === 10);
      expect(scale5?.averageRating).toBe(5);
      expect(scale5?.count).toBe(1);
      expect(scale10?.averageRating).toBe(10);
      expect(scale10?.count).toBe(1);

      // 2. Question analytics check
      const qAnalytics = await service.getQuestionAnalytics(tenantA, evolvingFormId, {
        formId: evolvingFormId,
        startDate: '2026-03-01',
        endDate: '2026-03-05',
      });
      const qItem = qAnalytics.questions.find((q) => q.questionId === evolvingQId);
      expect(qItem).toBeDefined();
      expect(qItem?.versions).toBeDefined();
      expect(qItem?.versions?.length).toBeGreaterThanOrEqual(2);
      expect(qItem?.ratingScales).toHaveLength(2);

      // 3. Forms analytics check
      const formAnalytics = await service.getFormsAnalytics(tenantA, {
        startDate: '2026-03-01',
        endDate: '2026-03-05',
      });
      const targetFormSummary = formAnalytics.forms.find((f) => f.formId === evolvingFormId);
      expect(targetFormSummary?.averageRating).toBeNull(); // Multiple scales on this form
      expect(targetFormSummary?.ratingScales).toHaveLength(2);
    });

    it('preserves historical text answers when a question changed type from SHORT_TEXT to RATING', async () => {
      const typeShiftFormId = 'f0000002-9999-8888-7777-666655554444';
      const typeShiftQId = 'q0000002-9999-8888-7777-666655554444';

      await prisma.feedbackForm.create({
        data: {
          id: typeShiftFormId,
          companyId: tenantA,
          title: 'Type Shift Form',
          slug: 'type-shift-form',
          status: 'PUBLISHED',
          questions: {
            create: [
              {
                id: typeShiftQId,
                questionType: 'RATING', // Currently a RATING question
                title: 'Feedback Score',
                validationRules: { minRating: 1, maxRating: 5 },
                version: 2,
              },
            ],
          },
        },
      });

      // Submit historical text answer under version 1 (SHORT_TEXT)
      await prisma.feedbackResponse.create({
        data: {
          id: 'r-typeshift-1111-2222-3333-444455556666',
          companyId: tenantA,
          formId: typeShiftFormId,
          submissionToken: 'sub_typeshift_1',
          submittedAt: new Date('2026-03-01T10:00:00.000Z'),
          answers: {
            create: [
              {
                questionId: typeShiftQId,
                questionTitle: 'General Comments',
                questionType: 'SHORT_TEXT',
                questionVersionSnapshot: 1,
                textValue: 'Great experience overall!',
              },
            ],
          },
        },
      });

      // Submit rating answer under version 2 (RATING)
      await prisma.feedbackResponse.create({
        data: {
          id: 'r-typeshift-2222-2222-3333-444455556666',
          companyId: tenantA,
          formId: typeShiftFormId,
          submissionToken: 'sub_typeshift_2',
          submittedAt: new Date('2026-03-02T10:00:00.000Z'),
          answers: {
            create: [
              {
                questionId: typeShiftQId,
                questionTitle: 'Feedback Score',
                questionType: 'RATING',
                questionVersionSnapshot: 2,
                validationRulesSnapshot: { minRating: 1, maxRating: 5 },
                numberValue: 4,
              },
            ],
          },
        },
      });

      const res = await service.getQuestionAnalytics(tenantA, typeShiftFormId, {
        formId: typeShiftFormId,
        startDate: '2026-03-01',
        endDate: '2026-03-05',
      });

      const q = res.questions.find((item) => item.questionId === typeShiftQId);
      expect(q).toBeDefined();
      expect(q?.versions).toHaveLength(2);

      const vText = q?.versions?.find((v) => v.questionType === 'SHORT_TEXT');
      expect(vText).toBeDefined();
      expect(vText?.textMetrics?.textAnswersCount).toBe(1);
      expect(vText?.textMetrics?.averageLength).toBeGreaterThan(0);

      const vRating = q?.versions?.find((v) => v.questionType === 'RATING');
      expect(vRating).toBeDefined();
      expect(vRating?.ratingMetrics?.averageRating).toBe(4);
    });
  });

  describe('9. Scale-Specific Trend Series', () => {
    it('sets legacy averageRating to null when different scales occur in different buckets and provides scale series', async () => {
      const trendFormId = 'f0000003-9999-8888-7777-666655554444';
      const trendQ5Id = 'q0000003-9999-8888-7777-666655554444';
      const trendQ10Id = 'q0000004-9999-8888-7777-666655554444';

      await prisma.feedbackForm.create({
        data: {
          id: trendFormId,
          companyId: tenantA,
          title: 'Trend Form Multi-scale',
          slug: 'trend-form-multi-scale',
          status: 'PUBLISHED',
          questions: {
            create: [
              {
                id: trendQ5Id,
                questionType: 'RATING',
                title: 'Rating 1-5',
                validationRules: { minRating: 1, maxRating: 5 },
              },
              {
                id: trendQ10Id,
                questionType: 'RATING',
                title: 'Rating 0-10',
                validationRules: { minRating: 0, maxRating: 10 },
              },
            ],
          },
        },
      });

      // Day 1: Only 1-5 answers
      await prisma.feedbackResponse.create({
        data: {
          id: 'r-trend-day1-1111-2222-3333-444455556666',
          companyId: tenantA,
          formId: trendFormId,
          submissionToken: 'sub_trend_day1',
          submittedAt: new Date('2026-04-01T10:00:00.000Z'),
          answers: {
            create: [
              {
                questionId: trendQ5Id,
                questionTitle: 'Rating 1-5',
                questionType: 'RATING',
                validationRulesSnapshot: { minRating: 1, maxRating: 5 },
                numberValue: 4,
              },
            ],
          },
        },
      });

      // Day 2: Only 0-10 answers
      await prisma.feedbackResponse.create({
        data: {
          id: 'r-trend-day2-2222-2222-3333-444455556666',
          companyId: tenantA,
          formId: trendFormId,
          submissionToken: 'sub_trend_day2',
          submittedAt: new Date('2026-04-02T10:00:00.000Z'),
          answers: {
            create: [
              {
                questionId: trendQ10Id,
                questionTitle: 'Rating 0-10',
                questionType: 'RATING',
                validationRulesSnapshot: { minRating: 0, maxRating: 10 },
                numberValue: 8,
              },
            ],
          },
        },
      });

      const res = await service.getTrends(tenantA, {
        formId: trendFormId,
        startDate: '2026-04-01',
        endDate: '2026-04-02',
        interval: 'day',
      });

      expect(res.buckets).toHaveLength(2);
      expect(res.ratingScales).toHaveLength(2);

      // Legacy averageRating across all buckets must be null because the period contains multiple scales!
      expect(res.buckets[0].averageRating).toBeNull();
      expect(res.buckets[1].averageRating).toBeNull();

      // But scale-specific metrics exist on both buckets!
      const bucket1 = res.buckets[0];
      const b1Scale5 = bucket1.ratingScales?.find((s) => s.maxRating === 5);
      const b1Scale10 = bucket1.ratingScales?.find((s) => s.maxRating === 10);
      expect(b1Scale5?.count).toBe(1);
      expect(b1Scale5?.averageRating).toBe(4);
      expect(b1Scale10?.count).toBe(0);
      expect(b1Scale10?.averageRating).toBeNull();

      const bucket2 = res.buckets[1];
      const b2Scale5 = bucket2.ratingScales?.find((s) => s.maxRating === 5);
      const b2Scale10 = bucket2.ratingScales?.find((s) => s.maxRating === 10);
      expect(b2Scale5?.count).toBe(0);
      expect(b2Scale5?.averageRating).toBeNull();
      expect(b2Scale10?.count).toBe(1);
      expect(b2Scale10?.averageRating).toBe(8);
    });
  });

  describe('10. Database Pagination for Computed Form Sorting', () => {
    it('sorts forms by responseCount with deterministic tie-breaking and pagination', async () => {
      const resDesc = await service.getFormsAnalytics(tenantA, {
        sortBy: 'responseCount',
        sortOrder: 'desc',
        limit: 2,
        page: 1,
      });

      expect(resDesc.forms).toHaveLength(2);
      expect(resDesc.forms[0].responseCount).toBeGreaterThanOrEqual(resDesc.forms[1].responseCount);

      const resAsc = await service.getFormsAnalytics(tenantA, {
        sortBy: 'responseCount',
        sortOrder: 'asc',
        limit: 2,
        page: 1,
      });

      expect(resAsc.forms).toHaveLength(2);
      expect(resAsc.forms[0].responseCount).toBeLessThanOrEqual(resAsc.forms[1].responseCount);
    });

    it('sorts forms by latestResponseAt with pagination', async () => {
      const res = await service.getFormsAnalytics(tenantA, {
        sortBy: 'latestResponseAt',
        sortOrder: 'desc',
        limit: 2,
        page: 1,
      });

      expect(res.forms).toHaveLength(2);
    });
  });

  describe('11. Effective Date Range Transparency', () => {
    it('returns exact effective ISO string boundaries when dates are omitted in getQuestionAnalytics', async () => {
      const res = await service.getQuestionAnalytics(tenantA, formA1Id, {
        formId: formA1Id,
      });

      expect(res.startDate).toBeTypeOf('string');
      expect(res.endDate).toBeTypeOf('string');
      expect(res.startDate).not.toBeNull();
      expect(res.endDate).not.toBeNull();
      expect(new Date(res.startDate).getTime()).toBeLessThan(new Date(res.endDate).getTime());
    });
  });

  describe('12. Default Rating Snapshot Persistence through FormsService & Visibility Across Analytics', () => {
    it('persists default 1-5 validationRulesSnapshot via FormsService.submitPublicFeedback and reflects in all analytics endpoints', async () => {
      const userOwnerId = 'u0000001-1111-2222-3333-444455556666';

      // 1. Create form via FormsService with default RATING (no validationRules), NPS (no rules), and custom 0-10 RATING
      const form = await formsService.createForm(tenantA, userOwnerId, {
        title: 'Product Experience Survey',
        slug: 'product-experience-survey',
        questions: [
          {
            title: 'Overall Rating Default',
            questionType: 'RATING',
            isRequired: true,
            orderIndex: 0,
            // validationRules omitted/null: should snapshot { minRating: 1, maxRating: 5 }
          },
          {
            title: 'NPS Score Default',
            questionType: 'NPS',
            isRequired: true,
            orderIndex: 1,
            // validationRules omitted/null: should snapshot { minRating: 0, maxRating: 10 }
          },
          {
            title: 'Custom Detailed Rating',
            questionType: 'RATING',
            isRequired: true,
            orderIndex: 2,
            validationRules: { minRating: 0, maxRating: 10 },
          },
        ],
      });

      // 2. Publish the form
      await formsService.publishForm(tenantA, form.id);

      const qRatingDefaultId = form.questions![0].id;
      const qNpsDefaultId = form.questions![1].id;
      const qCustomRatingId = form.questions![2].id;

      // 3. Submit public feedback through FormsService.submitPublicFeedback
      const submission = await formsService.submitPublicFeedback(form.slug, {
        submissionToken: 'sub_public_rating_defaults_001',
        answers: [
          {
            questionId: qRatingDefaultId,
            numberValue: 4,
          },
          {
            questionId: qNpsDefaultId,
            numberValue: 9,
          },
          {
            questionId: qCustomRatingId,
            numberValue: 8,
          },
        ],
      });

      expect(submission.submissionToken).toBeDefined();

      // 4. Verify snapshots in database
      const savedResp = await prisma.feedbackResponse.findFirst({
        where: { submissionToken: submission.submissionToken },
      });
      expect(savedResp).toBeDefined();

      const savedAnswers = await prisma.feedbackAnswer.findMany({
        where: { responseId: savedResp!.id },
      });

      const ansRatingDefault = savedAnswers.find((a) => a.questionId === qRatingDefaultId);
      const ansNpsDefault = savedAnswers.find((a) => a.questionId === qNpsDefaultId);
      const ansCustomRating = savedAnswers.find((a) => a.questionId === qCustomRatingId);

      expect(ansRatingDefault).toBeDefined();
      expect(ansRatingDefault?.validationRulesSnapshot).toEqual({ minRating: 1, maxRating: 5 });

      expect(ansNpsDefault).toBeDefined();
      expect(ansNpsDefault?.validationRulesSnapshot).toEqual({ minRating: 0, maxRating: 10 });

      expect(ansCustomRating).toBeDefined();
      expect(ansCustomRating?.validationRulesSnapshot).toEqual({ minRating: 0, maxRating: 10 });

      // 5. Verify appearance in getOverview
      const overview = await service.getOverview(tenantA, { formId: form.id });
      expect(overview.totalResponses).toBe(1);
      expect(overview.filteredResponses).toBe(1);
      expect(overview.ratingScales).toHaveLength(2); // 1-5 and 0-10
      const overviewScale5 = overview.ratingScales?.find((s) => s.maxRating === 5);
      const overviewScale10 = overview.ratingScales?.find((s) => s.maxRating === 10);
      expect(overviewScale5?.count).toBe(1);
      expect(overviewScale5?.averageRating).toBe(4);
      expect(overviewScale10?.count).toBe(2);
      expect(overviewScale10?.averageRating).toBe(8.5); // (9 + 8) / 2

      // 6. Verify appearance in getTrends
      const trends = await service.getTrends(tenantA, { formId: form.id, interval: 'day' });
      expect(trends.totalResponses).toBe(1);
      expect(trends.ratingScales).toHaveLength(2);

      // 7. Verify appearance in getRatings
      const ratings = await service.getRatings(tenantA, { formId: form.id });
      expect(ratings.totalRatings).toBe(3);
      expect(ratings.scales).toHaveLength(2);
      const rScale5 = ratings.scales.find((s) => s.maxRating === 5);
      expect(rScale5?.count).toBe(1);
      expect(rScale5?.averageRating).toBe(4);
      const rByQDefault = ratings.byQuestion.find((q) => q.questionId === qRatingDefaultId);
      expect(rByQDefault?.scale).toEqual({ minRating: 1, maxRating: 5 });
      expect(rByQDefault?.averageRating).toBe(4);

      // 8. Verify appearance in getQuestionAnalytics
      const qAnalytics = await service.getQuestionAnalytics(tenantA, form.id, { formId: form.id });
      expect(qAnalytics.questions).toHaveLength(3);

      const qItemRatingDefault = qAnalytics.questions.find((q) => q.questionId === qRatingDefaultId);
      expect(qItemRatingDefault?.ratingMetrics?.averageRating).toBe(4);
      expect(qItemRatingDefault?.ratingMetrics?.scale).toEqual({ minRating: 1, maxRating: 5 });

      const qItemNpsDefault = qAnalytics.questions.find((q) => q.questionId === qNpsDefaultId);
      expect(qItemNpsDefault?.ratingMetrics?.averageRating).toBe(9);
      expect(qItemNpsDefault?.ratingMetrics?.scale).toEqual({ minRating: 0, maxRating: 10 });

      // 9. Verify appearance in getFormsAnalytics
      const formsAnalytics = await service.getFormsAnalytics(tenantA, { search: 'Product Experience' });
      expect(formsAnalytics.forms).toHaveLength(1);
      expect(formsAnalytics.forms[0].responseCount).toBe(1);
      expect(formsAnalytics.forms[0].ratingScales).toHaveLength(2);
    });
  });

  describe('13. Historical Question-Version Metrics & Question Type Changes', () => {
    it('handles SHORT_TEXT -> RATING transition cleanly without cross-type metric contamination', async () => {
      const evolFormId = 'f0000001-1111-2222-3333-444455556666';
      const evolQId = 'q0000001-1111-2222-3333-444455556666';

      await prisma.feedbackForm.create({
        data: {
          id: evolFormId,
          companyId: tenantA,
          title: 'Evolving Question Form',
          slug: 'evolving-question-form',
          status: 'PUBLISHED',
        },
      });

      // Initially question was SHORT_TEXT (version 1)
      await prisma.formQuestion.create({
        data: {
          id: evolQId,
          formId: evolFormId,
          title: 'Your Opinion',
          questionType: 'RATING', // Currently updated to RATING (version 2)
          version: 2,
          orderIndex: 0,
        },
      });

      // Response 1: submitted when question was SHORT_TEXT (version 1)
      await prisma.feedbackResponse.create({
        data: {
          id: 'b0000001-1111-2222-3333-444455556666',
          companyId: tenantA,
          formId: evolFormId,
          submissionToken: 'sub_evol_1',
          submittedAt: new Date(),
          answers: {
            create: [
              {
                questionId: evolQId,
                questionTitle: 'Your Opinion (Text)',
                questionType: 'SHORT_TEXT',
                questionVersionSnapshot: 1,
                textValue: 'Super helpful support team',
              },
            ],
          },
        },
      });

      // Response 2: submitted when question evolved to RATING (version 2)
      await prisma.feedbackResponse.create({
        data: {
          id: 'b0000002-1111-2222-3333-444455556666',
          companyId: tenantA,
          formId: evolFormId,
          submissionToken: 'sub_evol_2',
          submittedAt: new Date(),
          answers: {
            create: [
              {
                questionId: evolQId,
                questionTitle: 'Your Opinion (Score)',
                questionType: 'RATING',
                questionVersionSnapshot: 2,
                validationRulesSnapshot: { minRating: 1, maxRating: 5 },
                numberValue: 5,
              },
            ],
          },
        },
      });

      const res = await service.getQuestionAnalytics(tenantA, evolFormId, { formId: evolFormId });
      expect(res.questions).toHaveLength(1);

      const qItem = res.questions[0];
      expect(qItem.questionType).toBe('RATING');
      expect(qItem.totalAnswers).toBe(1); // Only respondent to current RATING type
      expect(qItem.textMetrics).toBeUndefined(); // Old text metrics MUST NOT be on top-level RATING item
      expect(qItem.ratingMetrics?.averageRating).toBe(5);
      expect(qItem.ratingMetrics?.scale).toEqual({ minRating: 1, maxRating: 5 });

      // Check version breakdowns
      expect(qItem.versions).toHaveLength(2);
      const vText = qItem.versions?.find((v) => v.questionType === 'SHORT_TEXT');
      const vRating = qItem.versions?.find((v) => v.questionType === 'RATING');

      expect(vText).toBeDefined();
      expect(vText?.version).toBe(1);
      expect(vText?.textMetrics?.textAnswersCount).toBe(1);
      expect(vText?.textMetrics?.averageLength).toBe(26);
      expect(vText?.ratingMetrics).toBeUndefined();

      expect(vRating).toBeDefined();
      expect(vRating?.version).toBe(2);
      expect(vRating?.ratingMetrics?.averageRating).toBe(5);
      expect(vRating?.textMetrics).toBeUndefined();
    });

    it('handles SINGLE_CHOICE -> MULTIPLE_CHOICE transition cleanly and preserves historical choices', async () => {
      const choiceFormId = 'f0000002-1111-2222-3333-444455556666';
      const choiceQId = 'q0000002-1111-2222-3333-444455556666';

      await prisma.feedbackForm.create({
        data: {
          id: choiceFormId,
          companyId: tenantA,
          title: 'Choice Evolution Form',
          slug: 'choice-evolution-form',
          status: 'PUBLISHED',
        },
      });

      // Question is now MULTIPLE_CHOICE (version 2) with 3 options
      await prisma.formQuestion.create({
        data: {
          id: choiceQId,
          formId: choiceFormId,
          title: 'Preferred Devices',
          questionType: 'MULTIPLE_CHOICE',
          version: 2,
          orderIndex: 0,
          options: {
            create: [
              { label: 'Desktop', value: 'desktop', orderIndex: 0 },
              { label: 'Mobile Phone', value: 'mobile', orderIndex: 1 },
              { label: 'Tablet', value: 'tablet', orderIndex: 2 },
            ],
          },
        },
      });

      // Response 1: submitted when question was SINGLE_CHOICE (version 1)
      await prisma.feedbackResponse.create({
        data: {
          id: 'b0000003-1111-2222-3333-444455556666',
          companyId: tenantA,
          formId: choiceFormId,
          submissionToken: 'sub_choice_1',
          submittedAt: new Date(),
          answers: {
            create: [
              {
                questionId: choiceQId,
                questionTitle: 'Preferred Device',
                questionType: 'SINGLE_CHOICE',
                questionVersionSnapshot: 1,
                selectedOptionValue: 'desktop',
                selectedOptionLabel: 'Desktop PC', // Historical label
              },
            ],
          },
        },
      });

      // Response 2: submitted when question was MULTIPLE_CHOICE (version 2)
      await prisma.feedbackResponse.create({
        data: {
          id: 'b0000004-1111-2222-3333-444455556666',
          companyId: tenantA,
          formId: choiceFormId,
          submissionToken: 'sub_choice_2',
          submittedAt: new Date(),
          answers: {
            create: [
              {
                questionId: choiceQId,
                questionTitle: 'Preferred Devices',
                questionType: 'MULTIPLE_CHOICE',
                questionVersionSnapshot: 2,
                selectedOptions: [
                  { label: 'Mobile Phone', value: 'mobile' },
                  { label: 'Tablet', value: 'tablet' },
                ],
              },
            ],
          },
        },
      });

      const res = await service.getQuestionAnalytics(tenantA, choiceFormId, { formId: choiceFormId });
      const qItem = res.questions[0];

      expect(qItem.questionType).toBe('MULTIPLE_CHOICE');
      expect(qItem.totalAnswers).toBe(1); // Only version 2 respondent counted for top-level MULTIPLE_CHOICE

      // Top-level choice metrics reflect version 2 respondents
      const mobileOpt = qItem.choiceMetrics?.options.find((o) => o.value === 'mobile');
      const tabletOpt = qItem.choiceMetrics?.options.find((o) => o.value === 'tablet');
      const desktopOpt = qItem.choiceMetrics?.options.find((o) => o.value === 'desktop');
      expect(mobileOpt?.count).toBe(1);
      expect(mobileOpt?.percentage).toBe(100);
      expect(tabletOpt?.count).toBe(1);
      expect(tabletOpt?.percentage).toBe(100);
      expect(desktopOpt?.count).toBe(0);
      expect(desktopOpt?.percentage).toBe(0);

      // Check version breakdowns
      expect(qItem.versions).toHaveLength(2);
      const vSingle = qItem.versions?.find((v) => v.questionType === 'SINGLE_CHOICE');
      const vMulti = qItem.versions?.find((v) => v.questionType === 'MULTIPLE_CHOICE');

      expect(vSingle).toBeDefined();
      expect(vSingle?.version).toBe(1);
      expect(vSingle?.choiceMetrics?.options).toBeDefined();
      const vSingleDesktop = vSingle?.choiceMetrics?.options.find((o) => o.value === 'desktop');
      expect(vSingleDesktop?.count).toBe(1);
      expect(vSingleDesktop?.percentage).toBe(100);
      expect(vSingleDesktop?.historicalLabels).toContain('Desktop PC');

      expect(vMulti).toBeDefined();
      expect(vMulti?.version).toBe(2);
      expect(vMulti?.choiceMetrics?.options).toBeDefined();
      const vMultiMobile = vMulti?.choiceMetrics?.options.find((o) => o.value === 'mobile');
      const vMultiTablet = vMulti?.choiceMetrics?.options.find((o) => o.value === 'tablet');
      expect(vMultiMobile?.count).toBe(1);
      expect(vMultiTablet?.count).toBe(1);
    });

    it('handles SHORT_TEXT -> YES_NO transition without text "yes" leaking into boolean counts', async () => {
      const ynFormId = 'f0000003-1111-2222-3333-444455556666';
      const ynQId = 'q0000003-1111-2222-3333-444455556666';

      await prisma.feedbackForm.create({
        data: {
          id: ynFormId,
          companyId: tenantA,
          title: 'Yes No Form',
          slug: 'yes-no-form',
          status: 'PUBLISHED',
        },
      });

      // Question is now YES_NO (version 2)
      await prisma.formQuestion.create({
        data: {
          id: ynQId,
          formId: ynFormId,
          title: 'Recommend to a friend?',
          questionType: 'YES_NO',
          version: 2,
          orderIndex: 0,
        },
      });

      // Response 1: submitted when question was SHORT_TEXT (version 1) with text containing "yes"
      await prisma.feedbackResponse.create({
        data: {
          id: 'b0000005-1111-2222-3333-444455556666',
          companyId: tenantA,
          formId: ynFormId,
          submissionToken: 'sub_yn_1',
          submittedAt: new Date(),
          answers: {
            create: [
              {
                questionId: ynQId,
                questionTitle: 'Recommend feedback',
                questionType: 'SHORT_TEXT',
                questionVersionSnapshot: 1,
                textValue: 'yes, definitely recommend',
              },
            ],
          },
        },
      });

      // Response 2: submitted when question was YES_NO (version 2) with boolean false
      await prisma.feedbackResponse.create({
        data: {
          id: 'b0000006-1111-2222-3333-444455556666',
          companyId: tenantA,
          formId: ynFormId,
          submissionToken: 'sub_yn_2',
          submittedAt: new Date(),
          answers: {
            create: [
              {
                questionId: ynQId,
                questionTitle: 'Recommend to a friend?',
                questionType: 'YES_NO',
                questionVersionSnapshot: 2,
                booleanValue: false,
              },
            ],
          },
        },
      });

      const res = await service.getQuestionAnalytics(tenantA, ynFormId, { formId: ynFormId });
      const qItem = res.questions[0];

      expect(qItem.questionType).toBe('YES_NO');
      expect(qItem.totalAnswers).toBe(1); // Only version 2 respondent
      expect(qItem.textMetrics).toBeUndefined(); // Old text metrics do not contaminate top-level
      expect(qItem.yesNoMetrics).toEqual({
        yesCount: 0,
        noCount: 1,
        yesPercentage: 0,
        noPercentage: 100,
      });

      expect(qItem.versions).toHaveLength(2);
      const vText = qItem.versions?.find((v) => v.questionType === 'SHORT_TEXT');
      const vYn = qItem.versions?.find((v) => v.questionType === 'YES_NO');

      expect(vText?.textMetrics?.textAnswersCount).toBe(1);
      expect(vYn?.yesNoMetrics).toEqual({
        yesCount: 0,
        noCount: 1,
        yesPercentage: 0,
        noPercentage: 100,
      });
    });

    it('deduplicates duplicate answer rows for the same responseId', async () => {
      const dedupFormId = 'f0000004-1111-2222-3333-444455556666';
      const dedupQId = 'q0000004-1111-2222-3333-444455556666';

      await prisma.feedbackForm.create({
        data: {
          id: dedupFormId,
          companyId: tenantA,
          title: 'Dedup Form',
          slug: 'dedup-form',
          status: 'PUBLISHED',
        },
      });

      await prisma.formQuestion.create({
        data: {
          id: dedupQId,
          formId: dedupFormId,
          title: 'Rating Dedup',
          questionType: 'RATING',
          orderIndex: 0,
        },
      });

      // Response with 2 answer rows for the same questionId (duplicate row artifact)
      await prisma.feedbackResponse.create({
        data: {
          id: 'b0000007-1111-2222-3333-444455556666',
          companyId: tenantA,
          formId: dedupFormId,
          submissionToken: 'sub_dup_1',
          submittedAt: new Date(),
          answers: {
            create: [
              {
                questionId: dedupQId,
                questionTitle: 'Rating Dedup',
                questionType: 'RATING',
                validationRulesSnapshot: { minRating: 1, maxRating: 5 },
                numberValue: 4,
              },
              {
                questionId: dedupQId,
                questionTitle: 'Rating Dedup Duplicate',
                questionType: 'RATING',
                validationRulesSnapshot: { minRating: 1, maxRating: 5 },
                numberValue: 4,
              },
            ],
          },
        },
      });

      const res = await service.getQuestionAnalytics(tenantA, dedupFormId, { formId: dedupFormId });
      const qItem = res.questions[0];

      expect(qItem.totalAnswers).toBe(1); // Must be exactly 1 respondent, not 2
      expect(qItem.ratingMetrics?.distribution.find((d) => d.rating === 4)?.count).toBe(1);
    });

    it('excludes legacy answers with null validationRulesSnapshot from verified scale averages', async () => {
      const legFormId = 'f0000005-1111-2222-3333-444455556666';
      const legQId = 'q0000005-1111-2222-3333-444455556666';

      await prisma.feedbackForm.create({
        data: {
          id: legFormId,
          companyId: tenantA,
          title: 'Legacy Form',
          slug: 'legacy-form',
          status: 'PUBLISHED',
        },
      });

      await prisma.formQuestion.create({
        data: {
          id: legQId,
          formId: legFormId,
          title: 'Rating Legacy',
          questionType: 'RATING',
          orderIndex: 0,
        },
      });

      // Legacy response with null snapshot
      await prisma.feedbackResponse.create({
        data: {
          id: 'b0000008-1111-2222-3333-444455556666',
          companyId: tenantA,
          formId: legFormId,
          submissionToken: 'sub_leg_1',
          submittedAt: new Date(),
          answers: {
            create: [
              {
                questionId: legQId,
                questionTitle: 'Rating Legacy',
                questionType: 'RATING',
                validationRulesSnapshot: Prisma.DbNull,
                numberValue: 2,
              },
            ],
          },
        },
      });

      // Verified response with explicit snapshot
      await prisma.feedbackResponse.create({
        data: {
          id: 'b0000009-1111-2222-3333-444455556666',
          companyId: tenantA,
          formId: legFormId,
          submissionToken: 'sub_ver_2',
          submittedAt: new Date(),
          answers: {
            create: [
              {
                questionId: legQId,
                questionTitle: 'Rating Legacy',
                questionType: 'RATING',
                validationRulesSnapshot: { minRating: 1, maxRating: 5 },
                numberValue: 5,
              },
            ],
          },
        },
      });

      const res = await service.getQuestionAnalytics(tenantA, legFormId, { formId: legFormId });
      const qItem = res.questions[0];

      // Verified scale average must only include verified answers (average = 5, not (2+5)/2 = 3.5)
      expect(qItem.ratingMetrics?.averageRating).toBe(5);
      expect(qItem.ratingMetrics?.scale).toEqual({ minRating: 1, maxRating: 5 });
    });
  });

  describe('14. Case-Insensitive Form Search and Count Consistency in getFormsAnalytics', () => {
    it('performs case-insensitive search and maintains identical count with results', async () => {
      const tenantSearch = 'c0000003-1111-2222-3333-444455556666';
      await prisma.company.create({
        data: {
          id: tenantSearch,
          name: 'Search Test Co',
          slug: 'search-test-co',
          status: 'ACTIVE',
          isActive: true,
        },
      });

      await prisma.feedbackForm.create({
        data: {
          id: 'f0000006-1111-2222-3333-444455556666',
          companyId: tenantSearch,
          title: 'NPS Score Survey',
          internalName: 'NPS Internal 2026',
          slug: 'nps-score-survey-2026',
          status: 'PUBLISHED',
        },
      });

      await prisma.feedbackForm.create({
        data: {
          id: 'f0000007-1111-2222-3333-444455556666',
          companyId: tenantSearch,
          title: 'Customer nps Feedback',
          internalName: 'Draft nps form',
          slug: 'customer-nps-feedback',
          status: 'DRAFT',
        },
      });

      // 1. Lowercase search: 'nps'
      const resLower = await service.getFormsAnalytics(tenantSearch, { search: 'nps' });
      expect(resLower.pagination.totalItems).toBe(2);
      expect(resLower.forms).toHaveLength(2);

      // 2. Uppercase search: 'NPS'
      const resUpper = await service.getFormsAnalytics(tenantSearch, { search: 'NPS' });
      expect(resUpper.pagination.totalItems).toBe(2);
      expect(resUpper.forms).toHaveLength(2);
      expect(resUpper.pagination.totalItems).toBe(resLower.pagination.totalItems);

      // 3. Search combined with status filter
      const resPublished = await service.getFormsAnalytics(tenantSearch, { search: 'nps', status: 'PUBLISHED' });
      expect(resPublished.pagination.totalItems).toBe(1);
      expect(resPublished.forms).toHaveLength(1);
      expect(resPublished.forms[0].title).toBe('NPS Score Survey');

      // 4. Pagination consistency: limit 1, page 1 & 2
      const resPage1 = await service.getFormsAnalytics(tenantSearch, { search: 'nps', limit: 1, page: 1 });
      const resPage2 = await service.getFormsAnalytics(tenantSearch, { search: 'nps', limit: 1, page: 2 });
      expect(resPage1.forms).toHaveLength(1);
      expect(resPage2.forms).toHaveLength(1);
      expect(resPage1.forms[0].formId).not.toBe(resPage2.forms[0].formId);
      expect(resPage1.pagination.totalItems).toBe(2);
      expect(resPage2.pagination.totalItems).toBe(2);
    });
  });
});
