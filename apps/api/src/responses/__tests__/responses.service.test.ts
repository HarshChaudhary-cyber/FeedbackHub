/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ResponsesService } from '../responses.service';
import { PrismaService } from '../../prisma/prisma.service';
import { FormsService } from '../../forms/forms.service';
import { RateLimiterService } from '../../auth/rate-limiter.service';
import { CSV_UTF8_BOM } from '../../common/csv.util';

describe('ResponsesService', () => {
  let service: ResponsesService;
  let prisma: PrismaService;
  let formsService: FormsService;

  const tenantA = 'c0000001-1111-4222-8333-444455556666';
  const tenantB = 'c0000002-1111-4222-8333-444455556666';

  const formA1Id = 'a0000001-1111-4222-8333-444455556666';
  const formA2Id = 'a0000002-1111-4222-8333-444455556666';
  const formB1Id = 'b0000001-1111-4222-8333-444455556666';

  const qTextId = 'e0000001-1111-4222-8333-444455556666';
  const qRatingId = 'e0000002-1111-4222-8333-444455556666';
  const qMultiId = 'e0000003-1111-4222-8333-444455556666';
  const qYesNoId = 'e0000004-1111-4222-8333-444455556666';
  const qForm2Id = 'e0000005-1111-4222-8333-444455556666';
  const qFormBId = 'f0000001-1111-4222-8333-444455556666';

  let respAnonId: string;
  let respIdentId: string;
  let respTenantBId: string;

  beforeEach(async () => {
    prisma = new PrismaService();
    prisma.isInMemory = true;
    prisma.resetMemoryStore();

    service = new ResponsesService(prisma);
    formsService = new FormsService(prisma, new RateLimiterService());

    await prisma.company.create({
      data: { id: tenantA, name: 'Acme Corp', slug: 'acme', status: 'ACTIVE', isActive: true },
    });
    await prisma.company.create({
      data: { id: tenantB, name: 'Beta Corp', slug: 'beta', status: 'ACTIVE', isActive: true },
    });

    await prisma.feedbackForm.create({
      data: {
        id: formA1Id,
        companyId: tenantA,
        title: 'Product CSAT',
        slug: 'product-csat',
        status: 'PUBLISHED',
        audienceType: 'CUSTOMER',
        anonymityMode: 'RESPONDENT_CHOICE',
        questions: {
          create: [
            {
              id: qTextId,
              questionType: 'LONG_TEXT',
              title: 'Tell us more',
              orderIndex: 0,
              version: 2,
            },
            {
              id: qRatingId,
              questionType: 'RATING',
              title: 'Overall rating',
              orderIndex: 1,
              version: 1,
              validationRules: { minRating: 1, maxRating: 5 },
            },
            {
              id: qMultiId,
              questionType: 'MULTIPLE_CHOICE',
              title: 'Favorite areas',
              orderIndex: 2,
              version: 1,
            },
            {
              id: qYesNoId,
              questionType: 'YES_NO',
              title: 'Would recommend?',
              orderIndex: 3,
              version: 1,
            },
          ],
        },
      },
    });

    await prisma.feedbackForm.create({
      data: {
        id: formA2Id,
        companyId: tenantA,
        title: 'Onboarding Pulse',
        slug: 'onboarding-pulse',
        status: 'PUBLISHED',
        audienceType: 'EMPLOYEE',
        anonymityMode: 'ANONYMOUS_ONLY',
        questions: {
          create: [
            {
              id: qForm2Id,
              questionType: 'SHORT_TEXT',
              title: 'How was setup?',
              orderIndex: 0,
            },
          ],
        },
      },
    });

    await prisma.feedbackForm.create({
      data: {
        id: formB1Id,
        companyId: tenantB,
        title: 'Tenant B Private Form',
        slug: 'beta-private',
        status: 'PUBLISHED',
        questions: {
          create: [
            {
              id: qFormBId,
              questionType: 'SHORT_TEXT',
              title: 'Beta question',
              orderIndex: 0,
            },
          ],
        },
      },
    });

    // Anonymous response (even with lingering DB PII fields to prove strict masking)
    const rAnon = await prisma.feedbackResponse.create({
      data: {
        companyId: tenantA,
        formId: formA1Id,
        submissionToken: 'tok_anon_001',
        isAnonymous: true,
        respondentUserId: '11111111-1111-4222-8333-444455556666',
        respondentName: 'Secret Name Should Not Leak',
        respondentEmail: 'secret@example.com',
        ipHash: 'deadbeefhash',
        status: 'NEW',
        submittedAt: new Date('2026-02-10T10:00:00.000Z'),
        answers: {
          create: [
            {
              questionId: qYesNoId,
              questionTitle: 'Would recommend?',
              questionType: 'YES_NO',
              questionVersionSnapshot: 1,
              booleanValue: true,
            },
            {
              questionId: qTextId,
              questionTitle: 'Historical Old Prompt Title',
              questionType: 'SHORT_TEXT',
              questionVersionSnapshot: 1,
              textValue: '=cmd|"/C calc"!A0 Needs faster exports, with "quotes"',
            },
            {
              questionId: qRatingId,
              questionTitle: 'Overall rating',
              questionType: 'RATING',
              questionVersionSnapshot: 1,
              validationRulesSnapshot: { minRating: 1, maxRating: 5 },
              numberValue: 4,
            },
            {
              questionId: qMultiId,
              questionTitle: 'Favorite areas',
              questionType: 'MULTIPLE_CHOICE',
              questionVersionSnapshot: 1,
              selectedOptions: [
                { label: 'Speed', value: 'speed' },
                { label: 'Design', value: 'design' },
              ],
            },
          ],
        },
      },
    });
    respAnonId = rAnon.id;

    // Identified response
    const rIdent = await prisma.feedbackResponse.create({
      data: {
        companyId: tenantA,
        formId: formA2Id,
        submissionToken: 'tok_ident_002',
        isAnonymous: false,
        respondentUserId: '22222222-2222-4222-8333-444455556666',
        respondentName: 'Alice Rivera',
        respondentEmail: 'alice@example.com',
        ipHash: 'shouldneverexpose',
        status: 'RESOLVED',
        submittedAt: new Date('2026-02-12T15:30:00.000Z'),
        answers: {
          create: [
            {
              questionId: qForm2Id,
              questionTitle: 'How was setup?',
              questionType: 'SHORT_TEXT',
              textValue: 'Smooth onboarding with Unicode café',
            },
          ],
        },
      },
    });
    respIdentId = rIdent.id;

    // Tenant B response
    const rBeta = await prisma.feedbackResponse.create({
      data: {
        companyId: tenantB,
        formId: formB1Id,
        submissionToken: 'tok_beta_999',
        isAnonymous: false,
        respondentName: 'Bob Beta',
        respondentEmail: 'bob@beta.com',
        status: 'NEW',
        submittedAt: new Date('2026-02-13T12:00:00.000Z'),
        answers: {
          create: [
            {
              questionId: qFormBId,
              questionTitle: 'Beta question',
              questionType: 'SHORT_TEXT',
              textValue: 'Beta secret',
            },
          ],
        },
      },
    });
    respTenantBId = rBeta.id;

    void formsService;
  });

  it('lists paginated tenant-scoped responses and never exposes anonymous PII or tenant B data', async () => {
    const res = await service.listResponses(tenantA, { page: 1, limit: 10 });
    expect(res.pagination.totalItems).toBe(2);
    expect(res.responses.map((r) => r.submissionToken)).toEqual([
      'tok_ident_002',
      'tok_anon_001',
    ]);

    const anonRow = res.responses.find((r) => r.id === respAnonId)!;
    expect(anonRow.isAnonymous).toBe(true);
    expect(anonRow.respondentName).toBeNull();
    expect(anonRow.respondentEmail).toBeNull();
    expect((anonRow as any).ipHash).toBeUndefined();
    expect((anonRow as any).respondentUserId).toBeUndefined();

    const identRow = res.responses.find((r) => r.id === respIdentId)!;
    expect(identRow.isAnonymous).toBe(false);
    expect(identRow.respondentName).toBe('Alice Rivera');
    expect(identRow.respondentEmail).toBe('alice@example.com');
  });

  it('filters by formId, status, isAnonymous, date range, and prevents anonymous PII search leaks', async () => {
    const onlyAnon = await service.listResponses(tenantA, { isAnonymous: true });
    expect(onlyAnon.responses).toHaveLength(1);
    expect(onlyAnon.responses[0].id).toBe(respAnonId);

    const onlyResolved = await service.listResponses(tenantA, { status: 'RESOLVED' });
    expect(onlyResolved.responses).toHaveLength(1);
    expect(onlyResolved.responses[0].id).toBe(respIdentId);

    const byDate = await service.listResponses(tenantA, {
      startDate: '2026-02-10',
      endDate: '2026-02-10',
    });
    expect(byDate.responses).toHaveLength(1);
    expect(byDate.responses[0].id).toBe(respAnonId);

    // Searching by hidden secret@example.com must NOT return anonymous submission!
    const leakSearch = await service.listResponses(tenantA, {
      search: 'secret@example.com',
    });
    expect(leakSearch.responses).toHaveLength(0);

    // Searching identified respondent email works
    const identSearch = await service.listResponses(tenantA, {
      search: 'alice@example.com',
    });
    expect(identSearch.responses).toHaveLength(1);
    expect(identSearch.responses[0].id).toBe(respIdentId);

    // Searching answer text works
    const answerSearch = await service.listResponses(tenantA, {
      search: 'faster exports',
    });
    expect(answerSearch.responses).toHaveLength(1);
    expect(answerSearch.responses[0].id).toBe(respAnonId);
  });

  it('enforces tenant isolation on formId filter and response detail IDOR lookup', async () => {
    await expect(
      service.listResponses(tenantA, { formId: formB1Id })
    ).rejects.toThrow(NotFoundException);

    await expect(
      service.getResponseDetail(tenantA, respTenantBId)
    ).rejects.toThrow(NotFoundException);

    await expect(
      service.getResponseDetail(tenantA, 'not-a-uuid')
    ).rejects.toThrow(BadRequestException);
  });

  it('returns ordered detail with historical snapshots and strict anonymity', async () => {
    const detail = await service.getResponseDetail(tenantA, respAnonId);
    expect(detail.isAnonymous).toBe(true);
    expect(detail.respondentName).toBeNull();
    expect(detail.respondentEmail).toBeNull();
    expect((detail as any).ipHash).toBeUndefined();
    expect((detail as any).respondentUserId).toBeUndefined();

    // Ordered by question.orderIndex (0..3)
    expect(detail.answers.map((a) => a.questionId)).toEqual([
      qTextId,
      qRatingId,
      qMultiId,
      qYesNoId,
    ]);

    // Historical title & type preserved even after question evolved to v2 LONG_TEXT
    expect(detail.answers[0].questionTitle).toBe('Historical Old Prompt Title');
    expect(detail.answers[0].questionType).toBe('SHORT_TEXT');
    expect(detail.answers[0].questionVersion).toBe(1);
    expect(detail.answers[1].displayValue).toBe('4 / 5');
    expect(detail.answers[2].displayValue).toBe('Speed, Design');
    expect(detail.answers[3].displayValue).toBe('Yes');
  });

  it('exports CSV with UTF-8 BOM, question columns, formula protection, and anonymity masking', async () => {
    const chunks: string[] = [];
    let resolvedFilename = '';

    const result = await service.buildResponsesCsv(
      tenantA,
      { formId: formA1Id },
      {
        onHeadersReady: (fn) => {
          resolvedFilename = fn;
        },
        onChunk: (chunk) => {
          chunks.push(chunk);
        },
      }
    );

    expect(resolvedFilename).toMatch(/^feedback-responses-product-csat-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(result.rowCount).toBe(1);

    const csvText = chunks.join('');
    expect(csvText.startsWith(CSV_UTF8_BOM)).toBe(true);
    expect(csvText).not.toContain('Secret Name Should Not Leak');
    expect(csvText).not.toContain('secret@example.com');
    expect(csvText).not.toContain('deadbeefhash');
    // Formula prefix escaped + quotes doubled inside RFC4180 cell
    expect(csvText).toContain('"\'=cmd|""/C calc""!A0 Needs faster exports, with ""quotes"""');
    expect(csvText).toContain('"Speed, Design"');
    expect(csvText).toContain(',Yes\r\n');
  });

  it('processes >200 responses cleanly across multiple export batches without dropping rows', async () => {
    for (let i = 0; i < 250; i++) {
      await prisma.feedbackResponse.create({
        data: {
          companyId: tenantA,
          formId: formA2Id,
          submissionToken: `batch_tok_${String(i).padStart(3, '0')}`,
          isAnonymous: i % 2 === 0,
          respondentName: `User ${i}`,
          respondentEmail: `user${i}@example.com`,
          status: 'NEW',
          submittedAt: new Date(Date.UTC(2026, 2, 1, 0, Math.floor(i / 60), i % 60)),
          answers: {
            create: [
              {
                questionId: qForm2Id,
                questionTitle: 'How was setup?',
                questionType: 'SHORT_TEXT',
                textValue: `Answer ${i}`,
              },
            ],
          },
        },
      });
    }

    const chunks: string[] = [];
    const result = await service.buildResponsesCsv(
      tenantA,
      { status: 'NEW' },
      { onChunk: (c) => chunks.push(c) }
    );

    // 250 seeded NEW on formA2 + 1 NEW respAnonId on formA1
    expect(result.rowCount).toBe(251);
    const csv = chunks.join('');
    expect(csv).toContain('batch_tok_000');
    expect(csv).toContain('batch_tok_249');
  });
});
