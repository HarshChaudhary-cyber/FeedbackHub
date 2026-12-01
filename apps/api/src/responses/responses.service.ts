/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  isValidIsoCalendarDate,
  responseExportQuerySchema,
  responseIdParamSchema,
  responseListQuerySchema,
} from '@feedbackhub/validation';
import type {
  ChoiceOptionSnapshot,
  PaginatedResponsesResponse,
  PaginationMeta,
  QuestionValidationRules,
  ResponseDetailAnswer,
  ResponseDetailResponse,
  ResponseExportQuery,
  ResponseListQuery,
  ResponsePrimaryRatingPreview,
  ResponseStatus,
  ResponseSummaryItem,
} from '@feedbackhub/types';
import { PrismaService } from '../prisma/prisma.service';
import {
  CSV_UTF8_BOM,
  formatCsvRow,
  sanitizeExportFilename,
} from '../common/csv.util';
import type {
  ResponseExportQueryDto,
  ResponseListQueryDto,
} from './dto/responses.dto';

const EXPORT_BATCH_SIZE = 200;
const RATING_QUESTION_TYPES = new Set(['RATING', 'NPS', 'CSAT', 'LIKERT_SCALE']);

interface EffectiveOptionalDateRange {
  startDate?: Date;
  endDate?: Date;
}

@Injectable()
export class ResponsesService {
  private readonly logger = new Logger(ResponsesService.name);
  private readonly prisma: PrismaService;

  constructor(@Optional() prisma?: PrismaService) {
    this.prisma = prisma || new PrismaService();
  }

  private resolveOptionalDateRange(
    rawStart?: string,
    rawEnd?: string
  ): EffectiveOptionalDateRange {
    let startDate: Date | undefined;
    let endDate: Date | undefined;

    if (rawStart && rawStart.trim() !== '') {
      if (!isValidIsoCalendarDate(rawStart)) {
        throw new BadRequestException('Invalid startDate calendar date');
      }
      startDate = new Date(rawStart.trim());
    }

    if (rawEnd && rawEnd.trim() !== '') {
      if (!isValidIsoCalendarDate(rawEnd)) {
        throw new BadRequestException('Invalid endDate calendar date');
      }
      const trimmedEnd = rawEnd.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmedEnd)) {
        const [y, m, d] = trimmedEnd.split('-').map(Number);
        endDate = new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999));
      } else {
        endDate = new Date(trimmedEnd);
      }
    }

    if (startDate && endDate && startDate.getTime() > endDate.getTime()) {
      throw new BadRequestException('startDate must be before or equal to endDate');
    }

    return { startDate, endDate };
  }

  private async assertFormOwnership(
    tx: PrismaService,
    companyId: string,
    formId: string
  ): Promise<any> {
    const form = await tx.feedbackForm.findFirst({
      where: { id: formId, companyId },
      select: { id: true, title: true, slug: true, companyId: true },
    });
    if (!form) {
      throw new NotFoundException('Feedback form not found.');
    }
    return form;
  }

  private parseValidationRules(raw: unknown): QuestionValidationRules | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const obj = raw as Record<string, unknown>;
    const parsed: QuestionValidationRules = {};
    if (typeof obj.minRating === 'number' && Number.isFinite(obj.minRating)) {
      parsed.minRating = obj.minRating;
    }
    if (typeof obj.maxRating === 'number' && Number.isFinite(obj.maxRating)) {
      parsed.maxRating = obj.maxRating;
    }
    if (typeof obj.minLength === 'number' && Number.isFinite(obj.minLength)) {
      parsed.minLength = obj.minLength;
    }
    if (typeof obj.maxLength === 'number' && Number.isFinite(obj.maxLength)) {
      parsed.maxLength = obj.maxLength;
    }
    if (typeof obj.maxSelect === 'number' && Number.isFinite(obj.maxSelect)) {
      parsed.maxSelect = obj.maxSelect;
    }
    return Object.keys(parsed).length > 0 ? parsed : null;
  }

  private parseSelectedOptions(ans: any): ChoiceOptionSnapshot[] | null {
    if (Array.isArray(ans.selectedOptions) && ans.selectedOptions.length > 0) {
      const normalized = ans.selectedOptions
        .filter((item: any) => item && typeof item === 'object')
        .map((item: any) => ({
          label: String(item.label ?? item.value ?? ''),
          value: String(item.value ?? item.label ?? ''),
        }))
        .filter((item: ChoiceOptionSnapshot) => item.label.length > 0 || item.value.length > 0);
      if (normalized.length > 0) {
        return normalized;
      }
    }

    if (ans.selectedOptionLabel || ans.selectedOptionValue) {
      return [
        {
          label: String(ans.selectedOptionLabel ?? ans.selectedOptionValue ?? ''),
          value: String(ans.selectedOptionValue ?? ans.selectedOptionLabel ?? ''),
        },
      ];
    }

    if (Array.isArray(ans.jsonValue) && ans.jsonValue.length > 0) {
      const fromJson = ans.jsonValue
        .map((v: unknown) => {
          if (typeof v === 'string') return { label: v, value: v };
          if (v && typeof v === 'object') {
            const obj = v as Record<string, unknown>;
            const label = String(obj.label ?? obj.value ?? '');
            const value = String(obj.value ?? obj.label ?? '');
            return { label, value };
          }
          return null;
        })
        .filter((item: ChoiceOptionSnapshot | null): item is ChoiceOptionSnapshot =>
          Boolean(item && (item.label || item.value))
        );
      if (fromJson.length > 0) {
        return fromJson;
      }
    }

    return null;
  }

  private formatAnswerDisplayValue(ans: any, forCsv = false): string {
    const questionType = String(
      ans.questionType || ans.question?.questionType || 'SHORT_TEXT'
    );
    const rules = this.parseValidationRules(
      ans.validationRulesSnapshot ?? ans.question?.validationRules
    );

    if (RATING_QUESTION_TYPES.has(questionType)) {
      if (typeof ans.numberValue === 'number' && Number.isFinite(ans.numberValue)) {
        if (!forCsv && typeof rules?.maxRating === 'number') {
          return `${ans.numberValue} / ${rules.maxRating}`;
        }
        return String(ans.numberValue);
      }
      return '';
    }

    if (questionType === 'YES_NO') {
      if (typeof ans.booleanValue === 'boolean') {
        return ans.booleanValue ? 'Yes' : 'No';
      }
      return '';
    }

    if (questionType === 'SINGLE_CHOICE' || questionType === 'MULTIPLE_CHOICE') {
      const options = this.parseSelectedOptions(ans);
      if (options && options.length > 0) {
        return options.map((opt) => opt.label || opt.value).join(', ');
      }
      if (typeof ans.textValue === 'string') {
        return ans.textValue;
      }
      return '';
    }

    if (typeof ans.textValue === 'string' && ans.textValue.length > 0) {
      return ans.textValue;
    }
    if (typeof ans.numberValue === 'number' && Number.isFinite(ans.numberValue)) {
      return String(ans.numberValue);
    }
    if (typeof ans.booleanValue === 'boolean') {
      return ans.booleanValue ? 'Yes' : 'No';
    }
    if (ans.jsonValue !== null && ans.jsonValue !== undefined) {
      return typeof ans.jsonValue === 'string'
        ? ans.jsonValue
        : JSON.stringify(ans.jsonValue);
    }
    return '';
  }

  private sortAnswers(answers: any[]): any[] {
    return [...answers].sort((a, b) => {
      const orderA =
        typeof a.question?.orderIndex === 'number' ? a.question.orderIndex : 999999;
      const orderB =
        typeof b.question?.orderIndex === 'number' ? b.question.orderIndex : 999999;
      if (orderA !== orderB) {
        return orderA - orderB;
      }
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeA - timeB;
    });
  }

  private extractPrimaryPreview(sortedAnswers: any[]): {
    primaryPreview: string | null;
    primaryRating: ResponsePrimaryRatingPreview | null;
  } {
    let primaryRating: ResponsePrimaryRatingPreview | null = null;
    let primaryTextPreview: string | null = null;

    for (const ans of sortedAnswers) {
      const qType = String(ans.questionType || ans.question?.questionType || '');
      if (
        !primaryRating &&
        RATING_QUESTION_TYPES.has(qType) &&
        typeof ans.numberValue === 'number' &&
        Number.isFinite(ans.numberValue)
      ) {
        const rules = this.parseValidationRules(
          ans.validationRulesSnapshot ?? ans.question?.validationRules
        );
        const minRating =
          typeof rules?.minRating === 'number'
            ? rules.minRating
            : qType === 'NPS'
              ? 0
              : 1;
        const maxRating =
          typeof rules?.maxRating === 'number'
            ? rules.maxRating
            : qType === 'NPS'
              ? 10
              : 5;
        primaryRating = {
          value: ans.numberValue,
          minRating,
          maxRating,
        };
      }

      if (!primaryTextPreview) {
        const formatted = this.formatAnswerDisplayValue(ans, false).trim();
        if (formatted.length > 0 && !RATING_QUESTION_TYPES.has(qType)) {
          primaryTextPreview =
            formatted.length > 140 ? `${formatted.slice(0, 137)}...` : formatted;
        }
      }
    }

    if (!primaryTextPreview && sortedAnswers.length > 0) {
      const fallback = this.formatAnswerDisplayValue(sortedAnswers[0], false).trim();
      if (fallback.length > 0) {
        primaryTextPreview =
          fallback.length > 140 ? `${fallback.slice(0, 137)}...` : fallback;
      }
    }

    return {
      primaryPreview: primaryTextPreview,
      primaryRating,
    };
  }

  private mapResponseSummary(resp: any): ResponseSummaryItem {
    const isAnonymous = Boolean(resp.isAnonymous);
    const sortedAnswers = this.sortAnswers(Array.isArray(resp.answers) ? resp.answers : []);
    const { primaryPreview, primaryRating } = this.extractPrimaryPreview(sortedAnswers);

    return {
      id: resp.id,
      formId: resp.formId,
      formTitle: resp.form?.title ?? 'Untitled Form',
      formSlug: resp.form?.slug ?? '',
      submissionToken: resp.submissionToken,
      isAnonymous,
      // Strict anonymity protection: strip respondent identity fields when isAnonymous=true
      respondentName: isAnonymous ? null : (resp.respondentName ?? null),
      respondentEmail: isAnonymous ? null : (resp.respondentEmail ?? null),
      status: (resp.status || 'NEW') as ResponseStatus,
      submittedAt: new Date(resp.submittedAt).toISOString(),
      answerCount: sortedAnswers.length,
      primaryPreview,
      primaryRating,
    };
  }

  private mapResponseDetail(resp: any): ResponseDetailResponse {
    const isAnonymous = Boolean(resp.isAnonymous);
    const sortedAnswers = this.sortAnswers(Array.isArray(resp.answers) ? resp.answers : []);

    const answers: ResponseDetailAnswer[] = sortedAnswers.map((ans, index) => {
      const questionType = String(
        ans.questionType || ans.question?.questionType || 'SHORT_TEXT'
      );
      const questionTitle = String(
        ans.questionTitle || ans.question?.title || `Question ${index + 1}`
      );
      const validationRules = this.parseValidationRules(
        ans.validationRulesSnapshot ?? ans.question?.validationRules
      );
      const selectedOptions = this.parseSelectedOptions(ans);

      return {
        id: ans.id,
        questionId: ans.questionId,
        questionTitle,
        questionType,
        questionVersion:
          typeof ans.questionVersionSnapshot === 'number'
            ? ans.questionVersionSnapshot
            : typeof ans.question?.version === 'number'
              ? ans.question.version
              : null,
        orderIndex:
          typeof ans.question?.orderIndex === 'number' ? ans.question.orderIndex : index,
        validationRules,
        selectedOptionLabel: ans.selectedOptionLabel ?? null,
        selectedOptionValue: ans.selectedOptionValue ?? null,
        selectedOptions,
        textValue: ans.textValue ?? null,
        numberValue:
          typeof ans.numberValue === 'number' ? ans.numberValue : null,
        booleanValue:
          typeof ans.booleanValue === 'boolean' ? ans.booleanValue : null,
        jsonValue: ans.jsonValue ?? undefined,
        displayValue: this.formatAnswerDisplayValue(ans, false),
      };
    });

    return {
      id: resp.id,
      formId: resp.formId,
      formTitle: resp.form?.title ?? 'Untitled Form',
      formSlug: resp.form?.slug ?? '',
      audienceType: resp.form?.audienceType ?? 'CUSTOMER',
      anonymityMode: resp.form?.anonymityMode ?? 'ANONYMOUS_ONLY',
      submissionToken: resp.submissionToken,
      isAnonymous,
      // Strict anonymity protection: strip PII when response is anonymous
      respondentName: isAnonymous ? null : (resp.respondentName ?? null),
      respondentEmail: isAnonymous ? null : (resp.respondentEmail ?? null),
      status: (resp.status || 'NEW') as ResponseStatus,
      submittedAt: new Date(resp.submittedAt).toISOString(),
      createdAt: new Date(resp.createdAt).toISOString(),
      answers,
    };
  }

  private buildPrismaWhere(
    companyId: string,
    filters: {
      formId?: string;
      status?: ResponseStatus;
      isAnonymous?: boolean;
      search?: string;
    },
    dateRange: EffectiveOptionalDateRange
  ): any {
    const where: any = { companyId };

    if (filters.formId) {
      where.formId = filters.formId;
    }
    if (filters.status) {
      where.status = filters.status;
    }
    if (typeof filters.isAnonymous === 'boolean') {
      where.isAnonymous = filters.isAnonymous;
    }
    if (dateRange.startDate || dateRange.endDate) {
      where.submittedAt = {};
      if (dateRange.startDate) {
        where.submittedAt.gte = dateRange.startDate;
      }
      if (dateRange.endDate) {
        where.submittedAt.lte = dateRange.endDate;
      }
    }

    if (filters.search && filters.search.trim().length > 0) {
      const q = filters.search.trim();
      where.OR = [
        { submissionToken: { contains: q, mode: 'insensitive' } },
        { form: { title: { contains: q, mode: 'insensitive' } } },
        {
          // Never allow searching hidden PII on anonymous responses
          AND: [
            { isAnonymous: false },
            {
              OR: [
                { respondentName: { contains: q, mode: 'insensitive' } },
                { respondentEmail: { contains: q, mode: 'insensitive' } },
              ],
            },
          ],
        },
        {
          answers: {
            some: {
              OR: [
                { textValue: { contains: q, mode: 'insensitive' } },
                { selectedOptionLabel: { contains: q, mode: 'insensitive' } },
                { questionTitle: { contains: q, mode: 'insensitive' } },
              ],
            },
          },
        },
      ];
    }

    return where;
  }

  private filterInMemoryResponses(
    rows: any[],
    filters: {
      isAnonymous?: boolean;
      search?: string;
      sortBy: 'submittedAt' | 'status';
      sortOrder: 'asc' | 'desc';
    }
  ): any[] {
    let result = rows;

    if (typeof filters.isAnonymous === 'boolean') {
      result = result.filter((r) => Boolean(r.isAnonymous) === filters.isAnonymous);
    }

    if (filters.search && filters.search.trim().length > 0) {
      const q = filters.search.trim().toLowerCase();
      result = result.filter((r) => {
        if ((r.submissionToken || '').toLowerCase().includes(q)) return true;
        if ((r.form?.title || '').toLowerCase().includes(q)) return true;
        if (!r.isAnonymous) {
          if ((r.respondentName || '').toLowerCase().includes(q)) return true;
          if ((r.respondentEmail || '').toLowerCase().includes(q)) return true;
        }
        const answers = Array.isArray(r.answers) ? r.answers : [];
        return answers.some((ans: any) => {
          if ((ans.textValue || '').toLowerCase().includes(q)) return true;
          if ((ans.selectedOptionLabel || '').toLowerCase().includes(q)) return true;
          if ((ans.questionTitle || '').toLowerCase().includes(q)) return true;
          const opts = this.parseSelectedOptions(ans);
          if (opts?.some((o) => o.label.toLowerCase().includes(q))) return true;
          return false;
        });
      });
    }

    const dir = filters.sortOrder === 'asc' ? 1 : -1;
    return [...result].sort((a, b) => {
      if (filters.sortBy === 'status') {
        const cmp = String(a.status || '').localeCompare(String(b.status || ''));
        if (cmp !== 0) return cmp * dir;
      } else {
        const tA = new Date(a.submittedAt).getTime();
        const tB = new Date(b.submittedAt).getTime();
        if (tA !== tB) return (tA - tB) * dir;
      }
      return String(a.id).localeCompare(String(b.id));
    });
  }

  private buildSafeSelect() {
    // Explicit projection never selects ipHash or respondentUserId
    return {
      id: true,
      companyId: true,
      formId: true,
      submissionToken: true,
      isAnonymous: true,
      respondentName: true,
      respondentEmail: true,
      status: true,
      submittedAt: true,
      createdAt: true,
      form: {
        select: {
          id: true,
          title: true,
          slug: true,
          audienceType: true,
          anonymityMode: true,
        },
      },
      answers: {
        select: {
          id: true,
          responseId: true,
          questionId: true,
          questionTitle: true,
          questionType: true,
          questionVersionSnapshot: true,
          validationRulesSnapshot: true,
          selectedOptionLabel: true,
          selectedOptionValue: true,
          selectedOptions: true,
          textValue: true,
          numberValue: true,
          booleanValue: true,
          jsonValue: true,
          createdAt: true,
          question: {
            select: {
              id: true,
              title: true,
              questionType: true,
              orderIndex: true,
              version: true,
              validationRules: true,
            },
          },
        },
      },
    };
  }

  /**
   * GET /responses
   * Tenant-scoped paginated response explorer with search, filtering, and sorting.
   */
  async listResponses(
    companyId: string,
    query: ResponseListQuery | ResponseListQueryDto
  ): Promise<PaginatedResponsesResponse> {
    const parsed = responseListQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.errors.map((e) => e.message).join(', ')
      );
    }

    const {
      page,
      limit,
      formId,
      status,
      isAnonymous,
      search,
      startDate,
      endDate,
      sortBy,
      sortOrder,
    } = parsed.data;

    const dateRange = this.resolveOptionalDateRange(startDate, endDate);

    return this.prisma.withTenantContext(companyId, undefined, async (tx) => {
      if (formId) {
        await this.assertFormOwnership(tx, companyId, formId);
      }

      if (this.prisma.isInMemory) {
        const baseWhere: any = { companyId };
        if (formId) baseWhere.formId = formId;
        if (status) baseWhere.status = status;
        if (dateRange.startDate || dateRange.endDate) {
          baseWhere.submittedAt = {};
          if (dateRange.startDate) baseWhere.submittedAt.gte = dateRange.startDate;
          if (dateRange.endDate) baseWhere.submittedAt.lte = dateRange.endDate;
        }

        const rawRows = await tx.feedbackResponse.findMany({
          where: baseWhere,
          select: this.buildSafeSelect(),
        });
        const filtered = this.filterInMemoryResponses(rawRows, {
          isAnonymous,
          search,
          sortBy,
          sortOrder,
        });
        const totalItems = filtered.length;
        const totalPages = Math.max(1, Math.ceil(totalItems / limit));
        const safePage = Math.min(page, totalPages);
        const offset = (safePage - 1) * limit;
        const pageRows = filtered.slice(offset, offset + limit);

        const pagination: PaginationMeta = {
          totalItems,
          totalPages,
          currentPage: safePage,
          limit,
        };

        return {
          responses: pageRows.map((r) => this.mapResponseSummary(r)),
          pagination,
        };
      }

      const where = this.buildPrismaWhere(
        companyId,
        { formId, status, isAnonymous, search },
        dateRange
      );

      const totalItems = await tx.feedbackResponse.count({ where });
      const totalPages = Math.max(1, Math.ceil(totalItems / limit));
      const safePage = Math.min(page, totalPages);
      const skip = (safePage - 1) * limit;

      const rows = await tx.feedbackResponse.findMany({
        where,
        orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }],
        skip,
        take: limit,
        select: this.buildSafeSelect(),
      });

      const pagination: PaginationMeta = {
        totalItems,
        totalPages,
        currentPage: safePage,
        limit,
      };

      return {
        responses: rows.map((r: any) => this.mapResponseSummary(r)),
        pagination,
      };
    });
  }

  /**
   * GET /responses/:id
   * Returns complete tenant-scoped response details with historical snapshots
   * and strict anonymous respondent masking.
   */
  async getResponseDetail(
    companyId: string,
    responseId: string
  ): Promise<ResponseDetailResponse> {
    const parsedId = responseIdParamSchema.safeParse(responseId);
    if (!parsedId.success) {
      throw new BadRequestException('Invalid response ID format');
    }

    return this.prisma.withTenantContext(companyId, undefined, async (tx) => {
      const rows = await tx.feedbackResponse.findMany({
        where: {
          id: parsedId.data,
          companyId,
        },
        take: 1,
        select: this.buildSafeSelect(),
      });

      const resp = rows[0];
      if (!resp) {
        throw new NotFoundException('Feedback response not found.');
      }

      return this.mapResponseDetail(resp);
    });
  }

  /**
   * GET /responses/export
   * Generates UTF-8 BOM RFC 4180 CSV with formula-injection protection
   * processed in bounded batches inside tenant RLS transaction context.
   */
  async buildResponsesCsv(
    companyId: string,
    query: ResponseExportQuery | ResponseExportQueryDto,
    callbacks: {
      onHeadersReady?: (filename: string) => void;
      onChunk: (chunk: string) => void;
    }
  ): Promise<{ filename: string; rowCount: number }> {
    const parsed = responseExportQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.errors.map((e) => e.message).join(', ')
      );
    }

    const {
      formId,
      status,
      isAnonymous,
      search,
      startDate,
      endDate,
      sortBy,
      sortOrder,
    } = parsed.data;

    const dateRange = this.resolveOptionalDateRange(startDate, endDate);

    return this.prisma.withTenantContext(companyId, undefined, async (tx) => {
      let targetForm: any = null;
      let formQuestionCols: Array<{ id: string; title: string }> = [];

      if (formId) {
        targetForm = await this.assertFormOwnership(tx, companyId, formId);
        const questions = await tx.formQuestion.findMany({
          where: { formId },
          orderBy: { orderIndex: 'asc' },
          select: { id: true, title: true },
        });
        formQuestionCols = questions.map((q: any) => ({
          id: q.id,
          title: q.title,
        }));
      }

      const filename = sanitizeExportFilename(
        'feedback-responses',
        targetForm?.slug || undefined
      );

      callbacks.onHeadersReady?.(filename);
      callbacks.onChunk(CSV_UTF8_BOM);

      if (formQuestionCols.length > 0) {
        callbacks.onChunk(
          formatCsvRow([
            'Response ID',
            'Submission Token',
            'Form Title',
            'Submitted At',
            'Status',
            'Anonymity',
            'Respondent Name',
            'Respondent Email',
            ...formQuestionCols.map((q) => q.title),
          ])
        );
      } else {
        callbacks.onChunk(
          formatCsvRow([
            'Response ID',
            'Submission Token',
            'Form Title',
            'Form Slug',
            'Submitted At',
            'Status',
            'Anonymity',
            'Respondent Name',
            'Respondent Email',
            'Answer Count',
            'Answers',
          ])
        );
      }

      let rowCount = 0;

      const emitBatch = (batch: any[]) => {
        for (const resp of batch) {
          const isAnon = Boolean(resp.isAnonymous);
          const sortedAnswers = this.sortAnswers(
            Array.isArray(resp.answers) ? resp.answers : []
          );
          const anonLabel = isAnon ? 'Anonymous' : 'Identified';
          // Strict PII exclusion for anonymous submissions
          const respondentName = isAnon ? '' : (resp.respondentName ?? '');
          const respondentEmail = isAnon ? '' : (resp.respondentEmail ?? '');

          if (formQuestionCols.length > 0) {
            const answerByQuestionId = new Map<string, any>();
            for (const ans of sortedAnswers) {
              answerByQuestionId.set(ans.questionId, ans);
            }
            const questionValues = formQuestionCols.map((col) => {
              const ans = answerByQuestionId.get(col.id);
              return ans ? this.formatAnswerDisplayValue(ans, true) : '';
            });
            callbacks.onChunk(
              formatCsvRow([
                resp.id,
                resp.submissionToken,
                resp.form?.title ?? targetForm?.title ?? '',
                new Date(resp.submittedAt).toISOString(),
                resp.status || 'NEW',
                anonLabel,
                respondentName,
                respondentEmail,
                ...questionValues,
              ])
            );
          } else {
            const combinedAnswers = sortedAnswers
              .map((ans) => {
                const title =
                  ans.questionTitle || ans.question?.title || 'Question';
                const val = this.formatAnswerDisplayValue(ans, true);
                return val ? `${title}: ${val}` : '';
              })
              .filter((part) => part.length > 0)
              .join(' | ');

            callbacks.onChunk(
              formatCsvRow([
                resp.id,
                resp.submissionToken,
                resp.form?.title ?? '',
                resp.form?.slug ?? '',
                new Date(resp.submittedAt).toISOString(),
                resp.status || 'NEW',
                anonLabel,
                respondentName,
                respondentEmail,
                sortedAnswers.length,
                combinedAnswers,
              ])
            );
          }
          rowCount++;
        }
      };

      if (this.prisma.isInMemory) {
        const baseWhere: any = { companyId };
        if (formId) baseWhere.formId = formId;
        if (status) baseWhere.status = status;
        if (dateRange.startDate || dateRange.endDate) {
          baseWhere.submittedAt = {};
          if (dateRange.startDate) baseWhere.submittedAt.gte = dateRange.startDate;
          if (dateRange.endDate) baseWhere.submittedAt.lte = dateRange.endDate;
        }
        const rawRows = await tx.feedbackResponse.findMany({
          where: baseWhere,
          select: this.buildSafeSelect(),
        });
        const filtered = this.filterInMemoryResponses(rawRows, {
          isAnonymous,
          search,
          sortBy,
          sortOrder,
        });
        for (let i = 0; i < filtered.length; i += EXPORT_BATCH_SIZE) {
          emitBatch(filtered.slice(i, i + EXPORT_BATCH_SIZE));
        }
      } else {
        const where = this.buildPrismaWhere(
          companyId,
          { formId, status, isAnonymous, search },
          dateRange
        );
        let skip = 0;
        while (true) {
          const batch = await tx.feedbackResponse.findMany({
            where,
            orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }],
            skip,
            take: EXPORT_BATCH_SIZE,
            select: this.buildSafeSelect(),
          });
          if (!batch || batch.length === 0) {
            break;
          }
          emitBatch(batch);
          if (batch.length < EXPORT_BATCH_SIZE) {
            break;
          }
          skip += EXPORT_BATCH_SIZE;
        }
      }

      return { filename, rowCount };
    });
  }
}
