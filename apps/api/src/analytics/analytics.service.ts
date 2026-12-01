/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@feedbackhub/database';
import {
  analyticsOverviewQuerySchema,
  analyticsTrendsQuerySchema,
  analyticsRatingsQuerySchema,
  analyticsQuestionsQuerySchema,
  analyticsFormsQuerySchema,
  analyticsFormsExportQuerySchema,
  isValidIsoCalendarDate,
  MAX_QUESTION_ANALYTICS_RANGE_DAYS,
  MAX_QUESTION_ANALYTICS_RANGE_MS,
} from '@feedbackhub/validation';
import {
  CSV_UTF8_BOM,
  formatCsvRow,
  sanitizeExportFilename,
} from '../common/csv.util';
import type {
  AnalyticsOverviewResponse,
  AnalyticsTrendsResponse,
  AnalyticsRatingsResponse,
  AnalyticsQuestionsResponse,
  AnalyticsFormsResponse,
  TrendBucket,
  TrendBucketScaleRating,
  RatingScoreDistribution,
  RatingScaleBreakdown,
  RatingQuestionBreakdown,
  QuestionAnalyticsItem,
  QuestionVersionAnalytics,
  FormAnalyticsSummary,
  ChoiceOptionAnalytics,
  QuestionType,
} from '@feedbackhub/types';
import type {
  AnalyticsOverviewQueryDto,
  AnalyticsTrendsQueryDto,
  AnalyticsRatingsQueryDto,
  AnalyticsQuestionsQueryDto,
  AnalyticsFormsQueryDto,
} from './dto/analytics.dto';

interface EffectiveDateRange {
  effectiveStart: Date;
  effectiveEnd: Date;
  isCustomStart: boolean;
  isCustomEnd: boolean;
}

interface ResolvedRatingScale {
  verified: boolean;
  minRating: number;
  maxRating: number;
}

interface QuestionVersionScaleAgg {
  minRating: number;
  maxRating: number;
  count: number;
  sum: number;
  distMap: Map<number, number>;
}

interface QuestionVersionAggBucket {
  version: number | null;
  questionType: QuestionType;
  questionTitle: string | null;
  validationRules: Record<string, unknown> | null;
  textAnswersCount: number;
  textTotalLength: number;
  yesCount: number;
  noCount: number;
  ratingScalesMap: Map<string, QuestionVersionScaleAgg>;
  choiceCountsMap: Map<string, Map<string | null, number>>;
  choiceRespondents: number;
}

interface QuestionAggData {
  titlesByQuestion: Map<string, Set<string>>;
  versionsByQuestion: Map<string, Map<string, QuestionVersionAggBucket>>;
}

@Injectable()
export class AnalyticsService {
  private readonly logger = new Logger(AnalyticsService.name);
  private readonly prisma: PrismaService;

  constructor(@Optional() prisma?: PrismaService) {
    this.prisma = prisma || new PrismaService();
  }

  /**
   * Resolves consistent, strictly validated UTC date boundaries.
   * If both dates are supplied, uses both.
   * If only start date is supplied, uses startDate through now.
   * If only end date is supplied, uses a documented 30-day window ending on endDate.
   * If neither date is supplied, uses a documented default 30-day window ending now.
   * End dates without explicit time (YYYY-MM-DD) are inclusive (23:59:59.999Z).
   */
  private resolveEffectiveDateRange(rawStart?: string, rawEnd?: string): EffectiveDateRange {
    const now = new Date();
    let startDate: Date | undefined;
    let endDate: Date | undefined;
    const isCustomStart = Boolean(rawStart && rawStart.trim() !== '');
    const isCustomEnd = Boolean(rawEnd && rawEnd.trim() !== '');

    if (isCustomStart) {
      if (!isValidIsoCalendarDate(rawStart!)) {
        throw new BadRequestException('Invalid startDate calendar date');
      }
      startDate = new Date(rawStart!.trim());
      if (isNaN(startDate.getTime())) {
        throw new BadRequestException('Invalid startDate format');
      }
    }

    if (isCustomEnd) {
      if (!isValidIsoCalendarDate(rawEnd!)) {
        throw new BadRequestException('Invalid endDate calendar date');
      }
      const trimmedEnd = rawEnd!.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmedEnd)) {
        const [y, m, d] = trimmedEnd.split('-').map(Number);
        endDate = new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999));
      } else {
        endDate = new Date(trimmedEnd);
      }
      if (isNaN(endDate.getTime())) {
        throw new BadRequestException('Invalid endDate format');
      }
    }

    if (startDate && endDate && startDate.getTime() > endDate.getTime()) {
      throw new BadRequestException('startDate must be before or equal to endDate');
    }

    let effectiveEnd: Date;
    let effectiveStart: Date;

    if (startDate && endDate) {
      effectiveStart = startDate;
      effectiveEnd = endDate;
    } else if (startDate && !endDate) {
      effectiveStart = startDate;
      effectiveEnd = now;
    } else if (!startDate && endDate) {
      effectiveEnd = endDate;
      effectiveStart = new Date(effectiveEnd.getTime() - 30 * 24 * 60 * 60 * 1000);
    } else {
      effectiveEnd = now;
      effectiveStart = new Date(effectiveEnd.getTime() - 30 * 24 * 60 * 60 * 1000);
    }

    if (effectiveStart.getTime() > effectiveEnd.getTime()) {
      throw new BadRequestException('startDate must be before or equal to endDate');
    }

    return {
      effectiveStart,
      effectiveEnd,
      isCustomStart,
      isCustomEnd,
    };
  }

  /**
   * Asserts that a form exists and belongs to the given tenant using the transaction client.
   */
  private async assertFormOwnership(
    tx: PrismaService,
    companyId: string,
    formId: string
  ): Promise<any> {
    const form = await tx.feedbackForm.findFirst({
      where: {
        id: formId,
        companyId,
      },
    });

    if (!form) {
      throw new NotFoundException('Feedback form not found.');
    }

    return form;
  }

  /**
   * Validates if a rating answer satisfies configured min/max scale and finite integer semantics.
   */
  private isValidRatingValue(val: unknown, minRating: number, maxRating: number): boolean {
    if (val === null || val === undefined || typeof val !== 'number' || !Number.isFinite(val)) {
      return false;
    }
    if (val < minRating || val > maxRating) {
      return false;
    }
    // Check if integer (or within floating-point tolerance of an integer score)
    return Math.abs(val - Math.round(val)) < 0.001;
  }

  /**
   * Resolves the verified historical rating scale for an answer:
   * 1. Prefers validationRulesSnapshot recorded at submission time.
   * 2. Checks question validationRules if snapshot is absent.
   * 3. If no reliable scale can be established, returns unverified (never silently fabricates 1-5).
   */
  private resolveAnswerRatingScale(ans: {
    validationRulesSnapshot?: any;
    questionVersionSnapshot?: number | null;
    question?: { validationRules?: any };
  }): ResolvedRatingScale {
    const snapshot = ans.validationRulesSnapshot;
    if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) {
      const hasMin = snapshot.minRating !== undefined && snapshot.minRating !== null;
      const min =
        typeof snapshot.minRating === 'number' &&
        Number.isFinite(snapshot.minRating) &&
        Number.isInteger(snapshot.minRating) &&
        Math.abs(snapshot.minRating) <= 10000
          ? snapshot.minRating
          : undefined;
      const max =
        typeof snapshot.maxRating === 'number' &&
        Number.isFinite(snapshot.maxRating) &&
        Number.isInteger(snapshot.maxRating) &&
        Math.abs(snapshot.maxRating) <= 10000
          ? snapshot.maxRating
          : undefined;

      // Reject malformed non-numeric minRating instead of silently falling back to default min 1
      if (hasMin && min === undefined) {
        return { verified: false, minRating: 0, maxRating: 0 };
      }

      if (min !== undefined && max !== undefined && min < max) {
        return { verified: true, minRating: min, maxRating: max };
      }
      if (max !== undefined && !hasMin && max > 1) {
        return { verified: true, minRating: 1, maxRating: max };
      }
    }

    // Unverified / unknown scale: do not fabricate or borrow current question configuration
    return { verified: false, minRating: 0, maxRating: 0 };
  }

  /**
   * 1. GET /analytics/overview
   * High-level executive overview with metrics, scale-isolated ratings, and prior period comparisons.
   */
  async getOverview(
    companyId: string,
    query: AnalyticsOverviewQueryDto
  ): Promise<AnalyticsOverviewResponse> {
    const parsed = analyticsOverviewQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.errors[0]?.message || 'Invalid overview query');
    }

    return this.prisma.withTenantContext(companyId, undefined, async (tx) => {
      if (query.formId) {
        await this.assertFormOwnership(tx, companyId, query.formId);
      }

      const { effectiveStart, effectiveEnd } = this.resolveEffectiveDateRange(
        query.startDate,
        query.endDate
      );

      // Base filter for current tenant and optional form
      const baseWhere: any = { companyId };
      if (query.formId) {
        baseWhere.formId = query.formId;
      }

      // Total all-time responses for tenant (or scoped form) via DB COUNT
      const totalResponses = await tx.feedbackResponse.count({
        where: baseWhere,
      });

      // Published forms count via DB COUNT
      let publishedFormsCount = 0;
      if (query.formId) {
        const form = await tx.feedbackForm.findFirst({
          where: { id: query.formId, companyId, status: 'PUBLISHED' },
        });
        publishedFormsCount = form ? 1 : 0;
      } else {
        publishedFormsCount = await tx.feedbackForm.count({
          where: {
            companyId,
            status: 'PUBLISHED',
          },
        });
      }

      // Filtered responses count in current window via DB COUNT
      const windowWhere: any = {
        ...baseWhere,
        submittedAt: {
          gte: effectiveStart,
          lte: effectiveEnd,
        },
      };
      const filteredResponses = await tx.feedbackResponse.count({
        where: windowWhere,
      });

      let ratingScales: RatingScaleBreakdown[] = [];
      let totalValidRatingCount = 0;

      if (!this.prisma.isInMemory) {
        // Complete database-side aggregation for rating answers in PostgreSQL
        const formFilter = query.formId
          ? Prisma.sql`AND r."formId" = ${query.formId}::uuid`
          : Prisma.empty;

        const rawRatingRows = await (tx as any).$queryRaw<any[]>`
          SELECT 
            (a."validationRulesSnapshot"->>'minRating')::int AS "minRating",
            (a."validationRulesSnapshot"->>'maxRating')::int AS "maxRating",
            ROUND(a."numberValue")::int AS score,
            COUNT(*)::int AS count,
            SUM(a."numberValue")::float AS sum
          FROM "FeedbackAnswer" a
          JOIN "FeedbackResponse" r ON r.id = a."responseId"
          WHERE r."companyId" = ${companyId}::uuid
            AND r."submittedAt" >= ${effectiveStart}
            AND r."submittedAt" <= ${effectiveEnd}
            ${formFilter}
            AND a."questionType" IN ('RATING', 'CSAT', 'NPS', 'LIKERT_SCALE')
            AND a."validationRulesSnapshot" IS NOT NULL
            AND a."validationRulesSnapshot" ? 'minRating'
            AND a."validationRulesSnapshot" ? 'maxRating'
            AND a."numberValue" IS NOT NULL
            AND a."numberValue" >= (a."validationRulesSnapshot"->>'minRating')::numeric
            AND a."numberValue" <= (a."validationRulesSnapshot"->>'maxRating')::numeric
          GROUP BY 1, 2, 3
          ORDER BY 1, 2, 3
        `;

        const scaleMap = new Map<
          string,
          {
            minRating: number;
            maxRating: number;
            count: number;
            sum: number;
            distMap: Map<number, number>;
          }
        >();

        for (const row of rawRatingRows) {
          const minRating = Number(row.minRating);
          const maxRating = Number(row.maxRating);
          const score = Number(row.score);
          const count = Number(row.count) || 0;
          const sum = Number(row.sum) || 0;
          const scaleKey = `${minRating}-${maxRating}`;

          if (!scaleMap.has(scaleKey)) {
            const dist = new Map<number, number>();
            for (let r = minRating; r <= maxRating; r++) dist.set(r, 0);
            scaleMap.set(scaleKey, {
              minRating,
              maxRating,
              count: 0,
              sum: 0,
              distMap: dist,
            });
          }

          const scaleEntry = scaleMap.get(scaleKey)!;
          scaleEntry.count += count;
          scaleEntry.sum += sum;
          scaleEntry.distMap.set(score, (scaleEntry.distMap.get(score) || 0) + count);
          totalValidRatingCount += count;
        }

        ratingScales = Array.from(scaleMap.values()).map((s) => {
          const avg = s.count > 0 ? Math.round((s.sum / s.count) * 100) / 100 : 0;
          const distribution: RatingScoreDistribution[] = [];
          for (let r = s.minRating; r <= s.maxRating; r++) {
            const cnt = s.distMap.get(r) || 0;
            const pct = s.count > 0 ? Math.round((cnt / s.count) * 10000) / 100 : 0;
            distribution.push({ rating: r, count: cnt, percentage: pct });
          }
          return {
            minRating: s.minRating,
            maxRating: s.maxRating,
            averageRating: avg,
            count: s.count,
            distribution,
          };
        });
      } else {
        // Fallback for in-memory unit tests
        const ratingAnswers = await tx.feedbackAnswer.findMany({
          where: {
            response: windowWhere,
            questionType: { in: ['RATING', 'CSAT', 'NPS', 'LIKERT_SCALE'] },
          },
          select: {
            numberValue: true,
            validationRulesSnapshot: true,
            questionVersionSnapshot: true,
            question: {
              select: {
                validationRules: true,
              },
            },
          },
        });

        // Group rating answers strictly by verified historical scale: "min-max"
        const scaleMap = new Map<
          string,
          {
            minRating: number;
            maxRating: number;
            count: number;
            sum: number;
            distMap: Map<number, number>;
          }
        >();

        for (const ans of ratingAnswers) {
          const scale = this.resolveAnswerRatingScale(ans);
          if (!scale.verified) {
            // Unverified legacy scale: do NOT mix into known verified scales
            continue;
          }

          if (!this.isValidRatingValue(ans.numberValue, scale.minRating, scale.maxRating)) {
            continue;
          }

          const scaleKey = `${scale.minRating}-${scale.maxRating}`;
          if (!scaleMap.has(scaleKey)) {
            const dist = new Map<number, number>();
            for (let r = scale.minRating; r <= scale.maxRating; r++) dist.set(r, 0);
            scaleMap.set(scaleKey, {
              minRating: scale.minRating,
              maxRating: scale.maxRating,
              count: 0,
              sum: 0,
              distMap: dist,
            });
          }

          const scaleEntry = scaleMap.get(scaleKey)!;
          const score = Math.round(ans.numberValue!);
          scaleEntry.count++;
          scaleEntry.sum += ans.numberValue!;
          scaleEntry.distMap.set(score, (scaleEntry.distMap.get(score) || 0) + 1);
          totalValidRatingCount++;
        }

        // Format scale breakdowns
        ratingScales = Array.from(scaleMap.values()).map((s) => {
          const avg = s.count > 0 ? Math.round((s.sum / s.count) * 100) / 100 : 0;
          const distribution: RatingScoreDistribution[] = [];
          for (let r = s.minRating; r <= s.maxRating; r++) {
            const cnt = s.distMap.get(r) || 0;
            const pct = s.count > 0 ? Math.round((cnt / s.count) * 10000) / 100 : 0;
            distribution.push({ rating: r, count: cnt, percentage: pct });
          }
          return {
            minRating: s.minRating,
            maxRating: s.maxRating,
            averageRating: avg,
            count: s.count,
            distribution,
          };
        });
      }

      // Rating scale correctness:
      // If exactly 1 scale is present, return averageRating and ratingScale.
      // If multiple disparate scales exist, return averageRating = null.
      let averageRating: number | null = null;
      let ratingScale: { minRating: number; maxRating: number } | null = null;

      if (ratingScales.length === 1) {
        averageRating = ratingScales[0].averageRating;
        ratingScale = {
          minRating: ratingScales[0].minRating,
          maxRating: ratingScales[0].maxRating,
        };
      }

      // Prior period calculation: exactly equal duration immediately preceding effectiveStart
      const durationMs = effectiveEnd.getTime() - effectiveStart.getTime();
      const prevEnd = new Date(effectiveStart.getTime() - 1);
      const prevStart = new Date(prevEnd.getTime() - durationMs);

      const prevWindowWhere: any = {
        ...baseWhere,
        submittedAt: {
          gte: prevStart,
          lte: prevEnd,
        },
      };

      const prevCount = await tx.feedbackResponse.count({
        where: prevWindowWhere,
      });

      let prevAverageRating: number | null = null;
      let prevPeriodScaleKey: string | null = null;

      if (!this.prisma.isInMemory) {
        const formFilter = query.formId
          ? Prisma.sql`AND r."formId" = ${query.formId}::uuid`
          : Prisma.empty;

        const prevRawRows = await (tx as any).$queryRaw<any[]>`
          SELECT 
            (a."validationRulesSnapshot"->>'minRating')::int AS "minRating",
            (a."validationRulesSnapshot"->>'maxRating')::int AS "maxRating",
            COUNT(*)::int AS count,
            SUM(a."numberValue")::float AS sum
          FROM "FeedbackAnswer" a
          JOIN "FeedbackResponse" r ON r.id = a."responseId"
          WHERE r."companyId" = ${companyId}::uuid
            AND r."submittedAt" >= ${prevStart}
            AND r."submittedAt" <= ${prevEnd}
            ${formFilter}
            AND a."questionType" IN ('RATING', 'CSAT', 'NPS', 'LIKERT_SCALE')
            AND a."validationRulesSnapshot" IS NOT NULL
            AND a."validationRulesSnapshot" ? 'minRating'
            AND a."validationRulesSnapshot" ? 'maxRating'
            AND a."numberValue" IS NOT NULL
            AND a."numberValue" >= (a."validationRulesSnapshot"->>'minRating')::numeric
            AND a."numberValue" <= (a."validationRulesSnapshot"->>'maxRating')::numeric
          GROUP BY 1, 2
        `;

        if (prevRawRows.length === 1) {
          const single = prevRawRows[0];
          const cnt = Number(single.count) || 0;
          const sm = Number(single.sum) || 0;
          prevAverageRating = cnt > 0 ? Math.round((sm / cnt) * 100) / 100 : null;
          prevPeriodScaleKey = `${single.minRating}-${single.maxRating}`;
        }
      } else {
        const prevRatingAnswers = await tx.feedbackAnswer.findMany({
          where: {
            response: prevWindowWhere,
            questionType: { in: ['RATING', 'CSAT', 'NPS', 'LIKERT_SCALE'] },
          },
          select: {
            numberValue: true,
            validationRulesSnapshot: true,
            questionVersionSnapshot: true,
            question: {
              select: {
                validationRules: true,
              },
            },
          },
        });

        const prevScaleMap = new Map<string, { count: number; sum: number }>();
        for (const ans of prevRatingAnswers) {
          const scale = this.resolveAnswerRatingScale(ans);
          if (!scale.verified) continue;

          if (!this.isValidRatingValue(ans.numberValue, scale.minRating, scale.maxRating)) {
            continue;
          }

          const scaleKey = `${scale.minRating}-${scale.maxRating}`;
          if (!prevScaleMap.has(scaleKey)) {
            prevScaleMap.set(scaleKey, { count: 0, sum: 0 });
          }
          const entry = prevScaleMap.get(scaleKey)!;
          entry.count++;
          entry.sum += ans.numberValue!;
        }

        if (prevScaleMap.size === 1) {
          const single = Array.from(prevScaleMap.values())[0];
          prevAverageRating =
            single.count > 0 ? Math.round((single.sum / single.count) * 100) / 100 : null;
          prevPeriodScaleKey = Array.from(prevScaleMap.keys())[0];
        }
      }

      let responseChangePercentage: number | null = null;
      if (prevCount === 0) {
        responseChangePercentage = filteredResponses > 0 ? 100 : 0;
      } else {
        responseChangePercentage =
          Math.round(((filteredResponses - prevCount) / prevCount) * 10000) / 100;
      }

      // Rating change only valid when both periods have a single, identical scale
      let ratingChange: number | null = null;
      if (
        averageRating !== null &&
        prevAverageRating !== null &&
        ratingScales.length === 1 &&
        prevPeriodScaleKey !== null &&
        ratingScales[0].minRating + '-' + ratingScales[0].maxRating === prevPeriodScaleKey
      ) {
        ratingChange = Math.round((averageRating - prevAverageRating) * 100) / 100;
      }

      return {
        totalResponses,
        filteredResponses,
        publishedFormsCount,
        averageRating,
        ratingResponsesCount: totalValidRatingCount,
        ratingScale,
        ratingScales: ratingScales.length > 0 ? ratingScales : undefined,
        previousPeriod: {
          startDate: prevStart.toISOString(),
          endDate: prevEnd.toISOString(),
          responseCount: prevCount,
          averageRating: prevAverageRating,
          responseChangePercentage,
          ratingChange,
        },
      };
    });
  }

  /**
   * 2. GET /analytics/trends
   * Continuous zero-filled time-series submission buckets with safe monthly cursor logic,
   * scale-specific trend series, and scale-isolated averages.
   */
  async getTrends(
    companyId: string,
    query: AnalyticsTrendsQueryDto
  ): Promise<AnalyticsTrendsResponse> {
    const parsed = analyticsTrendsQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.errors[0]?.message || 'Invalid trends query');
    }

    return this.prisma.withTenantContext(companyId, undefined, async (tx) => {
      if (query.formId) {
        await this.assertFormOwnership(tx, companyId, query.formId);
      }

      const interval = query.interval || 'day';
      const { effectiveStart, effectiveEnd } = this.resolveEffectiveDateRange(
        query.startDate,
        query.endDate
      );

      // Verify interval limits
      const diffDays =
        (effectiveEnd.getTime() - effectiveStart.getTime()) / (1000 * 60 * 60 * 24);
      if (interval === 'day' && diffDays > 366) {
        throw new BadRequestException('Daily trends cannot exceed 365 days');
      }
      if (interval === 'week' && diffDays > 735) {
        throw new BadRequestException('Weekly trends cannot exceed 104 weeks');
      }
      if (interval === 'month' && diffDays > 1835) {
        throw new BadRequestException('Monthly trends cannot exceed 60 months');
      }

      // Query responses inside window
      const where: any = {
        companyId,
        submittedAt: {
          gte: effectiveStart,
          lte: effectiveEnd,
        },
      };
      if (query.formId) {
        where.formId = query.formId;
      }

      // Helper to generate ISO bucket date keys using UTC
      const formatBucketKey = (d: Date): string => {
        const year = d.getUTCFullYear();
        const month = String(d.getUTCMonth() + 1).padStart(2, '0');
        const day = String(d.getUTCDate()).padStart(2, '0');

        if (interval === 'month') {
          return `${year}-${month}-01`;
        }
        if (interval === 'week') {
          // Monday-aligned UTC week
          const cur = new Date(Date.UTC(year, d.getUTCMonth(), d.getUTCDate()));
          const dayOfWeek = cur.getUTCDay(); // 0 is Sun, 1 is Mon
          const diffToMon = (dayOfWeek + 6) % 7;
          cur.setUTCDate(cur.getUTCDate() - diffToMon);
          const wy = cur.getUTCFullYear();
          const wm = String(cur.getUTCMonth() + 1).padStart(2, '0');
          const wd = String(cur.getUTCDate()).padStart(2, '0');
          return `${wy}-${wm}-${wd}`;
        }
        return `${year}-${month}-${day}`;
      };

      // Generate zero-filled buckets using safe cursor incrementation
      const bucketsMap = new Map<
        string,
        {
          count: number;
          scaleMap: Map<
            string,
            { min: number; max: number; count: number; sum: number; distMap: Map<number, number> }
          >;
        }
      >();

      if (interval === 'month') {
        const cursor = new Date(
          Date.UTC(effectiveStart.getUTCFullYear(), effectiveStart.getUTCMonth(), 1)
        );
        const endMonthBoundary = new Date(
          Date.UTC(effectiveEnd.getUTCFullYear(), effectiveEnd.getUTCMonth(), 1)
        );

        while (cursor.getTime() <= endMonthBoundary.getTime()) {
          const key = formatBucketKey(cursor);
          if (!bucketsMap.has(key)) {
            bucketsMap.set(key, { count: 0, scaleMap: new Map() });
          }
          cursor.setUTCMonth(cursor.getUTCMonth() + 1);
          cursor.setUTCDate(1);
        }
      } else if (interval === 'week') {
        const cursor = new Date(
          Date.UTC(
            effectiveStart.getUTCFullYear(),
            effectiveStart.getUTCMonth(),
            effectiveStart.getUTCDate()
          )
        );
        const dow = cursor.getUTCDay();
        const diff = (dow + 6) % 7;
        cursor.setUTCDate(cursor.getUTCDate() - diff);

        const endBoundary = new Date(
          Date.UTC(
            effectiveEnd.getUTCFullYear(),
            effectiveEnd.getUTCMonth(),
            effectiveEnd.getUTCDate()
          )
        );

        while (cursor.getTime() <= endBoundary.getTime()) {
          const key = formatBucketKey(cursor);
          if (!bucketsMap.has(key)) {
            bucketsMap.set(key, { count: 0, scaleMap: new Map() });
          }
          cursor.setUTCDate(cursor.getUTCDate() + 7);
        }
      } else {
        const cursor = new Date(
          Date.UTC(
            effectiveStart.getUTCFullYear(),
            effectiveStart.getUTCMonth(),
            effectiveStart.getUTCDate()
          )
        );
        const endBoundary = new Date(
          Date.UTC(
            effectiveEnd.getUTCFullYear(),
            effectiveEnd.getUTCMonth(),
            effectiveEnd.getUTCDate()
          )
        );

        while (cursor.getTime() <= endBoundary.getTime()) {
          const key = formatBucketKey(cursor);
          if (!bucketsMap.has(key)) {
            bucketsMap.set(key, { count: 0, scaleMap: new Map() });
          }
          cursor.setUTCDate(cursor.getUTCDate() + 1);
        }
      }

      // Track all distinct verified scales observed anywhere across the entire query period
      const allPeriodScalesMap = new Map<string, { minRating: number; maxRating: number }>();
      let totalResponses = 0;

      if (!this.prisma.isInMemory) {
        // Complete database-side aggregation for trends in PostgreSQL
        const formFilter = query.formId
          ? Prisma.sql`AND r."formId" = ${query.formId}::uuid`
          : Prisma.empty;

        const countRes = await (tx as any).$queryRaw<any[]>`
          SELECT COUNT(*)::int AS count
          FROM "FeedbackResponse" r
          WHERE r."companyId" = ${companyId}::uuid
            AND r."submittedAt" >= ${effectiveStart}
            AND r."submittedAt" <= ${effectiveEnd}
            ${formFilter}
        `;
        totalResponses = Number(countRes[0]?.count) || 0;

        const bucketCounts = await (tx as any).$queryRaw<any[]>`
          SELECT 
            CASE 
              WHEN ${interval} = 'month' THEN to_char(date_trunc('month', r."submittedAt" AT TIME ZONE 'UTC'), 'YYYY-MM-01')
              WHEN ${interval} = 'week' THEN to_char(date_trunc('week', r."submittedAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD')
              ELSE to_char(r."submittedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD')
            END AS bucket_key,
            COUNT(*)::int AS count
          FROM "FeedbackResponse" r
          WHERE r."companyId" = ${companyId}::uuid
            AND r."submittedAt" >= ${effectiveStart}
            AND r."submittedAt" <= ${effectiveEnd}
            ${formFilter}
          GROUP BY 1
        `;

        for (const bc of bucketCounts) {
          const key = String(bc.bucket_key);
          const b = bucketsMap.get(key);
          if (b) {
            b.count = Number(bc.count) || 0;
          }
        }

        const bucketRatings = await (tx as any).$queryRaw<any[]>`
          SELECT 
            CASE 
              WHEN ${interval} = 'month' THEN to_char(date_trunc('month', r."submittedAt" AT TIME ZONE 'UTC'), 'YYYY-MM-01')
              WHEN ${interval} = 'week' THEN to_char(date_trunc('week', r."submittedAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD')
              ELSE to_char(r."submittedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD')
            END AS bucket_key,
            (a."validationRulesSnapshot"->>'minRating')::int AS "minRating",
            (a."validationRulesSnapshot"->>'maxRating')::int AS "maxRating",
            ROUND(a."numberValue")::int AS score,
            COUNT(*)::int AS count,
            SUM(a."numberValue")::float AS sum
          FROM "FeedbackAnswer" a
          JOIN "FeedbackResponse" r ON r.id = a."responseId"
          WHERE r."companyId" = ${companyId}::uuid
            AND r."submittedAt" >= ${effectiveStart}
            AND r."submittedAt" <= ${effectiveEnd}
            ${formFilter}
            AND a."questionType" IN ('RATING', 'CSAT', 'NPS', 'LIKERT_SCALE')
            AND a."validationRulesSnapshot" IS NOT NULL
            AND a."validationRulesSnapshot" ? 'minRating'
            AND a."validationRulesSnapshot" ? 'maxRating'
            AND a."numberValue" IS NOT NULL
            AND a."numberValue" >= (a."validationRulesSnapshot"->>'minRating')::numeric
            AND a."numberValue" <= (a."validationRulesSnapshot"->>'maxRating')::numeric
          GROUP BY 1, 2, 3, 4
          ORDER BY 1, 2, 3, 4
        `;

        for (const br of bucketRatings) {
          const key = String(br.bucket_key);
          const minRating = Number(br.minRating);
          const maxRating = Number(br.maxRating);
          const score = Number(br.score);
          const count = Number(br.count) || 0;
          const sum = Number(br.sum) || 0;

          const scaleKey = `${minRating}-${maxRating}`;
          allPeriodScalesMap.set(scaleKey, { minRating, maxRating });

          const bucket = bucketsMap.get(key);
          if (bucket) {
            if (!bucket.scaleMap.has(scaleKey)) {
              const dist = new Map<number, number>();
              for (let r = minRating; r <= maxRating; r++) dist.set(r, 0);
              bucket.scaleMap.set(scaleKey, {
                min: minRating,
                max: maxRating,
                count: 0,
                sum: 0,
                distMap: dist,
              });
            }

            const s = bucket.scaleMap.get(scaleKey)!;
            s.count += count;
            s.sum += sum;
            s.distMap.set(score, (s.distMap.get(score) || 0) + count);
          }
        }
      } else {
        // Fallback for in-memory unit tests
        const responses = await tx.feedbackResponse.findMany({
          where,
          select: {
            id: true,
            submittedAt: true,
            answers: {
              where: {
                questionType: { in: ['RATING', 'CSAT', 'NPS', 'LIKERT_SCALE'] },
              },
              select: {
                numberValue: true,
                validationRulesSnapshot: true,
                questionVersionSnapshot: true,
                question: {
                  select: {
                    validationRules: true,
                  },
                },
              },
            },
          },
        });
        totalResponses = responses.length;

        for (const resp of responses) {
          const subDate =
            resp.submittedAt instanceof Date ? resp.submittedAt : new Date(resp.submittedAt);
          const key = formatBucketKey(subDate);
          const bucket = bucketsMap.get(key);
          if (bucket) {
            bucket.count++;
            if (resp.answers && Array.isArray(resp.answers)) {
              for (const ans of resp.answers) {
                const scale = this.resolveAnswerRatingScale(ans);
                if (!scale.verified) continue;

                if (!this.isValidRatingValue(ans.numberValue, scale.minRating, scale.maxRating)) {
                  continue;
                }

                const scaleKey = `${scale.minRating}-${scale.maxRating}`;
                allPeriodScalesMap.set(scaleKey, {
                  minRating: scale.minRating,
                  maxRating: scale.maxRating,
                });

                if (!bucket.scaleMap.has(scaleKey)) {
                  const dist = new Map<number, number>();
                  for (let r = scale.minRating; r <= scale.maxRating; r++) dist.set(r, 0);
                  bucket.scaleMap.set(scaleKey, {
                    min: scale.minRating,
                    max: scale.maxRating,
                    count: 0,
                    sum: 0,
                    distMap: dist,
                  });
                }

                const s = bucket.scaleMap.get(scaleKey)!;
                const score = Math.round(ans.numberValue!);
                s.count++;
                s.sum += ans.numberValue!;
                s.distMap.set(score, (s.distMap.get(score) || 0) + 1);
              }
            }
          }
        }
      }

      const distinctPeriodScales = Array.from(allPeriodScalesMap.values());
      const hasSinglePeriodScale = distinctPeriodScales.length === 1;

      // Format sorted output
      const sortedKeys = Array.from(bucketsMap.keys()).sort();
      const buckets: TrendBucket[] = sortedKeys.map((k) => {
        const data = bucketsMap.get(k)!;

        // Legacy averageRating: only populated if the COMPLETE requested period has ONE unambiguous rating scale
        let legacyAverageRating: number | null = null;
        if (hasSinglePeriodScale && data.scaleMap.size === 1) {
          const single = Array.from(data.scaleMap.values())[0];
          legacyAverageRating =
            single.count > 0 ? Math.round((single.sum / single.count) * 100) / 100 : null;
        }

        // Scale-specific series breakdowns for this bucket (zero-filled across distinct period scales)
        let ratingScales: TrendBucketScaleRating[] | undefined;
        if (distinctPeriodScales.length > 0) {
          ratingScales = distinctPeriodScales.map((ps) => {
            const scaleKey = `${ps.minRating}-${ps.maxRating}`;
            const sData = data.scaleMap.get(scaleKey);
            const count = sData ? sData.count : 0;
            const avg =
              sData && sData.count > 0 ? Math.round((sData.sum / sData.count) * 100) / 100 : null;

            const distribution: RatingScoreDistribution[] = [];
            for (let r = ps.minRating; r <= ps.maxRating; r++) {
              const cnt = sData ? sData.distMap.get(r) || 0 : 0;
              const pct = count > 0 ? Math.round((cnt / count) * 10000) / 100 : 0;
              distribution.push({ rating: r, count: cnt, percentage: pct });
            }

            return {
              minRating: ps.minRating,
              maxRating: ps.maxRating,
              averageRating: avg,
              count,
              distribution,
            };
          });
        }

        return {
          date: k,
          count: data.count,
          averageRating: legacyAverageRating,
          ratingScales,
        };
      });

      return {
        interval,
        startDate: effectiveStart.toISOString(),
        endDate: effectiveEnd.toISOString(),
        formId: query.formId ?? null,
        buckets,
        totalResponses,
        ratingScales: distinctPeriodScales.length > 0 ? distinctPeriodScales : undefined,
      };
    });
  }

  /**
   * 3. GET /analytics/ratings
   * Scale-aware rating aggregations, distributions, and question breakdowns without conflating scales.
   */
  async getRatings(
    companyId: string,
    query: AnalyticsRatingsQueryDto
  ): Promise<AnalyticsRatingsResponse> {
    const parsed = analyticsRatingsQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.errors[0]?.message || 'Invalid ratings query');
    }

    return this.prisma.withTenantContext(companyId, undefined, async (tx) => {
      if (query.formId) {
        await this.assertFormOwnership(tx, companyId, query.formId);
      }

      const { effectiveStart, effectiveEnd } = this.resolveEffectiveDateRange(
        query.startDate,
        query.endDate
      );

      // Fetch rating answers in window
      const responseWhere: any = {
        companyId,
        submittedAt: {
          gte: effectiveStart,
          lte: effectiveEnd,
        },
      };
      if (query.formId) {
        responseWhere.formId = query.formId;
      }

      // Aggregate rating answers by scale and by question
      const scaleAgg = new Map<
        string,
        {
          minRating: number;
          maxRating: number;
          count: number;
          sum: number;
          distributionMap: Map<number, number>;
        }
      >();

      const questionAgg = new Map<
        string,
        {
          questionId: string;
          questionTitle: string;
          formId: string;
          formTitle: string;
          minRating: number;
          maxRating: number;
          count: number;
          sum: number;
          distributionMap: Map<number, number>;
        }
      >();

      let totalRatingsCount = 0;

      if (!this.prisma.isInMemory) {
        // Complete database-side aggregation for ratings in PostgreSQL
        const formFilter = query.formId
          ? Prisma.sql`AND r."formId" = ${query.formId}::uuid`
          : Prisma.empty;

        const rawRatingRows = await (tx as any).$queryRaw<any[]>`
          SELECT 
            a."questionId",
            COALESCE(a."questionTitle", q.title, 'Rating Question') AS "questionTitle",
            r."formId",
            COALESCE(f.title, 'Feedback Form') AS "formTitle",
            (a."validationRulesSnapshot"->>'minRating')::int AS "minRating",
            (a."validationRulesSnapshot"->>'maxRating')::int AS "maxRating",
            ROUND(a."numberValue")::int AS score,
            COUNT(*)::int AS count,
            SUM(a."numberValue")::float AS sum
          FROM "FeedbackAnswer" a
          JOIN "FeedbackResponse" r ON r.id = a."responseId"
          LEFT JOIN "FeedbackForm" f ON f.id = r."formId"
          LEFT JOIN "FormQuestion" q ON q.id = a."questionId"
          WHERE r."companyId" = ${companyId}::uuid
            AND r."submittedAt" >= ${effectiveStart}
            AND r."submittedAt" <= ${effectiveEnd}
            ${formFilter}
            AND a."questionType" IN ('RATING', 'CSAT', 'NPS', 'LIKERT_SCALE')
            AND a."validationRulesSnapshot" IS NOT NULL
            AND a."validationRulesSnapshot" ? 'minRating'
            AND a."validationRulesSnapshot" ? 'maxRating'
            AND a."numberValue" IS NOT NULL
            AND a."numberValue" >= (a."validationRulesSnapshot"->>'minRating')::numeric
            AND a."numberValue" <= (a."validationRulesSnapshot"->>'maxRating')::numeric
          GROUP BY 1, 2, 3, 4, 5, 6, 7
          ORDER BY "minRating", "maxRating", score
        `;

        for (const row of rawRatingRows) {
          const minRating = Number(row.minRating);
          const maxRating = Number(row.maxRating);
          const score = Number(row.score);
          const count = Number(row.count) || 0;
          const sum = Number(row.sum) || 0;
          const scaleKey = `${minRating}-${maxRating}`;

          if (!scaleAgg.has(scaleKey)) {
            const dist = new Map<number, number>();
            for (let r = minRating; r <= maxRating; r++) dist.set(r, 0);
            scaleAgg.set(scaleKey, {
              minRating,
              maxRating,
              count: 0,
              sum: 0,
              distributionMap: dist,
            });
          }

          const scaleData = scaleAgg.get(scaleKey)!;
          scaleData.count += count;
          scaleData.sum += sum;
          scaleData.distributionMap.set(score, (scaleData.distributionMap.get(score) || 0) + count);

          const qKey = `${row.questionId}_${scaleKey}`;
          if (!questionAgg.has(qKey)) {
            const dist = new Map<number, number>();
            for (let r = minRating; r <= maxRating; r++) dist.set(r, 0);
            questionAgg.set(qKey, {
              questionId: row.questionId,
              questionTitle: row.questionTitle,
              formId: row.formId,
              formTitle: row.formTitle,
              minRating,
              maxRating,
              count: 0,
              sum: 0,
              distributionMap: dist,
            });
          }

          const qData = questionAgg.get(qKey)!;
          qData.count += count;
          qData.sum += sum;
          qData.distributionMap.set(score, (qData.distributionMap.get(score) || 0) + count);

          totalRatingsCount += count;
        }
      } else {
        // Fallback for in-memory unit tests
        const responses = await tx.feedbackResponse.findMany({
          where: responseWhere,
          select: {
            id: true,
            formId: true,
            form: {
              select: {
                title: true,
              },
            },
            answers: {
              where: {
                questionType: { in: ['RATING', 'CSAT', 'NPS', 'LIKERT_SCALE'] },
              },
              select: {
                questionId: true,
                questionTitle: true,
                numberValue: true,
                validationRulesSnapshot: true,
                questionVersionSnapshot: true,
                question: {
                  select: {
                    title: true,
                    validationRules: true,
                  },
                },
              },
            },
          },
        });

        for (const resp of responses) {
          if (!resp.answers || !Array.isArray(resp.answers)) continue;

          for (const ans of resp.answers) {
            const scale = this.resolveAnswerRatingScale(ans);
            if (!scale.verified) continue;

            if (!this.isValidRatingValue(ans.numberValue, scale.minRating, scale.maxRating)) {
              continue;
            }

            const score = Math.round(ans.numberValue!);
            const scaleKey = `${scale.minRating}-${scale.maxRating}`;

            if (!scaleAgg.has(scaleKey)) {
              const dist = new Map<number, number>();
              for (let r = scale.minRating; r <= scale.maxRating; r++) dist.set(r, 0);
              scaleAgg.set(scaleKey, {
                minRating: scale.minRating,
                maxRating: scale.maxRating,
                count: 0,
                sum: 0,
                distributionMap: dist,
              });
            }

            const scaleData = scaleAgg.get(scaleKey)!;
            scaleData.count++;
            scaleData.sum += ans.numberValue!;
            scaleData.distributionMap.set(score, (scaleData.distributionMap.get(score) || 0) + 1);

            // By question tracking: isolated by questionId AND historical scale
            const qKey = `${ans.questionId}_${scaleKey}`;
            if (!questionAgg.has(qKey)) {
              const dist = new Map<number, number>();
              for (let r = scale.minRating; r <= scale.maxRating; r++) dist.set(r, 0);
              questionAgg.set(qKey, {
                questionId: ans.questionId,
                questionTitle: ans.questionTitle || ans.question?.title || 'Rating Question',
                formId: resp.formId,
                formTitle: resp.form?.title || 'Feedback Form',
                minRating: scale.minRating,
                maxRating: scale.maxRating,
                count: 0,
                sum: 0,
                distributionMap: dist,
              });
            }

            const qData = questionAgg.get(qKey)!;
            qData.count++;
            qData.sum += ans.numberValue!;
            qData.distributionMap.set(score, (qData.distributionMap.get(score) || 0) + 1);

            totalRatingsCount++;
          }
        }
      }

      // Build scales array
      const scales: RatingScaleBreakdown[] = Array.from(scaleAgg.values()).map((s) => {
        const avg = s.count > 0 ? Math.round((s.sum / s.count) * 100) / 100 : 0;
        const distribution: RatingScoreDistribution[] = [];
        for (let r = s.minRating; r <= s.maxRating; r++) {
          const cnt = s.distributionMap.get(r) || 0;
          const pct = s.count > 0 ? Math.round((cnt / s.count) * 10000) / 100 : 0;
          distribution.push({ rating: r, count: cnt, percentage: pct });
        }
        return {
          minRating: s.minRating,
          maxRating: s.maxRating,
          averageRating: avg,
          count: s.count,
          distribution,
        };
      });

      // Build byQuestion array
      const byQuestion: RatingQuestionBreakdown[] = Array.from(questionAgg.values()).map((q) => {
        const avg = q.count > 0 ? Math.round((q.sum / q.count) * 100) / 100 : 0;
        const distribution: RatingScoreDistribution[] = [];
        for (let r = q.minRating; r <= q.maxRating; r++) {
          const cnt = q.distributionMap.get(r) || 0;
          const pct = q.count > 0 ? Math.round((cnt / q.count) * 10000) / 100 : 0;
          distribution.push({ rating: r, count: cnt, percentage: pct });
        }
        return {
          questionId: q.questionId,
          questionTitle: q.questionTitle,
          formId: q.formId,
          formTitle: q.formTitle,
          scale: {
            minRating: q.minRating,
            maxRating: q.maxRating,
          },
          averageRating: avg,
          count: q.count,
          distribution,
        };
      });

      let overallAverage: number | null = null;
      let distribution: RatingScoreDistribution[] = [];

      if (scales.length === 1) {
        overallAverage = scales[0].averageRating;
        distribution = scales[0].distribution;
      }

      return {
        overallAverage,
        totalRatings: totalRatingsCount,
        scales,
        byQuestion,
        distribution,
      };
    });
  }

  /**
   * 4. GET /analytics/questions
   * Deep question-level analysis with PostgreSQL-side aggregation, respondent-based percentages,
   * historical snapshot preservation, version-aware breakdowns, and effective date range transparency.
   */
  async getQuestionAnalytics(
    companyId: string,
    formId: string,
    query: AnalyticsQuestionsQueryDto
  ): Promise<AnalyticsQuestionsResponse> {
    const targetFormId = formId || query.formId;
    const parsed = analyticsQuestionsQuerySchema.safeParse({
      ...query,
      formId: targetFormId,
    });
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.errors[0]?.message || 'Invalid questions query');
    }

    return this.prisma.withTenantContext(companyId, undefined, async (tx) => {
      const form = await this.assertFormOwnership(tx, companyId, targetFormId);

      const { effectiveStart, effectiveEnd } = this.resolveEffectiveDateRange(
        query.startDate,
        query.endDate
      );

      if (effectiveEnd.getTime() - effectiveStart.getTime() > MAX_QUESTION_ANALYTICS_RANGE_MS) {
        throw new BadRequestException(
          `Question analytics date range cannot exceed ${MAX_QUESTION_ANALYTICS_RANGE_DAYS} days`
        );
      }

      // Fetch questions metadata (bounded per form) with active and historical options
      const questions = await tx.formQuestion.findMany({
        where: { formId: targetFormId },
        include: {
          options: {
            orderBy: { orderIndex: 'asc' },
          },
        },
        orderBy: { orderIndex: 'asc' },
      });

      const responseWhere: any = {
        companyId,
        formId: targetFormId,
        submittedAt: {
          gte: effectiveStart,
          lte: effectiveEnd,
        },
      };

      const totalResponses = await tx.feedbackResponse.count({
        where: responseWhere,
      });

      const aggData: QuestionAggData =
        questions.length === 0
          ? { titlesByQuestion: new Map(), versionsByQuestion: new Map() }
          : !this.prisma.isInMemory
            ? await this.aggregateQuestionMetricsInPostgres(
              tx,
              companyId,
              targetFormId,
              effectiveStart,
              effectiveEnd
            )
            : await this.aggregateQuestionMetricsInMemory(tx, responseWhere, questions);

      const questionAnalyticsList: QuestionAnalyticsItem[] = questions.map((q) =>
        this.buildQuestionAnalyticsItem(q, aggData, totalResponses)
      );

      return {
        formId: form.id,
        formTitle: form.title,
        totalResponses,
        startDate: effectiveStart.toISOString(),
        endDate: effectiveEnd.toISOString(),
        questions: questionAnalyticsList,
      };
    });
  }

  private getOrCreateVersionBucket(
    versionsByQuestion: Map<string, Map<string, QuestionVersionAggBucket>>,
    questionId: string,
    version: number | null,
    questionType: QuestionType,
    questionTitle: string | null = null,
    validationRules: Record<string, unknown> | null = null
  ): QuestionVersionAggBucket {
    let qVersions = versionsByQuestion.get(questionId);
    if (!qVersions) {
      qVersions = new Map();
      versionsByQuestion.set(questionId, qVersions);
    }
    const vKey = `${version ?? 'legacy'}_${questionType}`;
    let bucket = qVersions.get(vKey);
    if (!bucket) {
      bucket = {
        version,
        questionType,
        questionTitle,
        validationRules,
        textAnswersCount: 0,
        textTotalLength: 0,
        yesCount: 0,
        noCount: 0,
        ratingScalesMap: new Map(),
        choiceCountsMap: new Map(),
        choiceRespondents: 0,
      };
      qVersions.set(vKey, bucket);
    }
    return bucket;
  }

  private addScaleScoreToMap(
    scalesMap: Map<string, QuestionVersionScaleAgg>,
    minRating: number,
    maxRating: number,
    score: number,
    count: number,
    sum: number
  ): void {
    const scaleKey = `${minRating}-${maxRating}`;
    let entry = scalesMap.get(scaleKey);
    if (!entry) {
      const distMap = new Map<number, number>();
      for (let r = minRating; r <= maxRating; r++) distMap.set(r, 0);
      entry = { minRating, maxRating, count: 0, sum: 0, distMap };
      scalesMap.set(scaleKey, entry);
    }
    entry.count += count;
    entry.sum += sum;
    entry.distMap.set(score, (entry.distMap.get(score) || 0) + count);
  }

  private addChoiceCountToMap(
    choiceCountsMap: Map<string, Map<string | null, number>>,
    optionValue: string,
    optionLabel: string | null,
    count: number
  ): void {
    let labelMap = choiceCountsMap.get(optionValue);
    if (!labelMap) {
      labelMap = new Map();
      choiceCountsMap.set(optionValue, labelMap);
    }
    labelMap.set(optionLabel, (labelMap.get(optionLabel) || 0) + count);
  }

  /**
   * Production PostgreSQL aggregation path for question analytics.
   * Executes parameterized SQL aggregations inside the tenant transaction without fetching raw answer rows.
   */
  private async aggregateQuestionMetricsInPostgres(
    tx: PrismaService,
    companyId: string,
    formId: string,
    effectiveStart: Date,
    effectiveEnd: Date
  ): Promise<QuestionAggData> {
    const titlesByQuestion = new Map<string, Set<string>>();
    const versionsByQuestion = new Map<string, Map<string, QuestionVersionAggBucket>>();

    // 1. Version summary + historical titles + text + yes/no metrics (deduped deterministically per questionId, responseId)
    const summaryRows = await (tx as any).$queryRaw<any[]>`
      WITH deduped_answers AS (
        SELECT DISTINCT ON (a."questionId", a."responseId")
          a."id",
          a."responseId",
          a."questionId",
          a."questionTitle",
          COALESCE(NULLIF(a."questionType", ''), q."questionType") AS "histType",
          a."questionVersionSnapshot",
          a."validationRulesSnapshot",
          a."textValue",
          a."booleanValue",
          a."createdAt"
        FROM "FeedbackAnswer" a
        JOIN "FeedbackResponse" r ON r.id = a."responseId"
        JOIN "FormQuestion" q ON q.id = a."questionId"
        WHERE r."companyId" = ${companyId}::uuid
          AND r."formId" = ${formId}::uuid
          AND q."formId" = ${formId}::uuid
          AND r."submittedAt" >= ${effectiveStart}
          AND r."submittedAt" <= ${effectiveEnd}
        ORDER BY a."questionId", a."responseId", a."createdAt" ASC, a."id" ASC
      )
      SELECT
        d."questionId",
        d."questionVersionSnapshot",
        d."histType",
        (ARRAY_AGG(BTRIM(d."questionTitle", E' \t\r\n') ORDER BY d."createdAt" ASC, d."id" ASC)
          FILTER (WHERE d."questionTitle" IS NOT NULL AND BTRIM(d."questionTitle", E' \t\r\n') <> ''))[1] AS "sampleTitle",
        (ARRAY_AGG(d."validationRulesSnapshot" ORDER BY d."createdAt" ASC, d."id" ASC)
          FILTER (WHERE d."validationRulesSnapshot" IS NOT NULL))[1] AS "sampleRules",
        ARRAY_AGG(DISTINCT BTRIM(d."questionTitle", E' \t\r\n'))
          FILTER (WHERE d."questionTitle" IS NOT NULL AND BTRIM(d."questionTitle", E' \t\r\n') <> '') AS "distinctTitles",
        COUNT(*) FILTER (
          WHERE d."histType" IN ('SHORT_TEXT', 'LONG_TEXT')
            AND d."textValue" IS NOT NULL
            AND BTRIM(d."textValue", E' \t\r\n') <> ''
        )::int AS "textAnswersCount",
        COALESCE(
          SUM(LENGTH(BTRIM(d."textValue", E' \t\r\n'))) FILTER (
            WHERE d."histType" IN ('SHORT_TEXT', 'LONG_TEXT')
              AND d."textValue" IS NOT NULL
              AND BTRIM(d."textValue", E' \t\r\n') <> ''
          ),
          0
        )::float AS "textTotalLength",
        COUNT(*) FILTER (
          WHERE d."histType" = 'YES_NO'
            AND (
              d."booleanValue" = true
              OR (d."booleanValue" IS NULL AND LOWER(BTRIM(COALESCE(d."textValue", ''), E' \t\r\n')) IN ('yes', 'true'))
            )
        )::int AS "yesCount",
        COUNT(*) FILTER (
          WHERE d."histType" = 'YES_NO'
            AND (
              d."booleanValue" = false
              OR (d."booleanValue" IS NULL AND LOWER(BTRIM(COALESCE(d."textValue", ''), E' \t\r\n')) IN ('no', 'false'))
            )
        )::int AS "noCount"
      FROM deduped_answers d
      GROUP BY d."questionId", d."questionVersionSnapshot", d."histType"
      ORDER BY d."questionId", d."questionVersionSnapshot" ASC NULLS LAST, d."histType" ASC
    `;

    if (summaryRows.length === 0) {
      return { titlesByQuestion, versionsByQuestion };
    }

    let hasRating = false;
    let hasSingleChoice = false;
    let hasMultiChoice = false;

    for (const row of summaryRows) {
      const qId = String(row.questionId);
      const histType = String(row.histType) as QuestionType;
      const histVersion =
        row.questionVersionSnapshot !== null && row.questionVersionSnapshot !== undefined
          ? Number(row.questionVersionSnapshot)
          : null;

      if (['RATING', 'CSAT', 'NPS', 'LIKERT_SCALE'].includes(histType)) hasRating = true;
      if (histType === 'SINGLE_CHOICE') hasSingleChoice = true;
      if (histType === 'MULTIPLE_CHOICE') hasMultiChoice = true;

      if (Array.isArray(row.distinctTitles)) {
        let titleSet = titlesByQuestion.get(qId);
        if (!titleSet) {
          titleSet = new Set();
          titlesByQuestion.set(qId, titleSet);
        }
        for (const t of row.distinctTitles) {
          if (typeof t === 'string' && t.trim() !== '') {
            titleSet.add(t.trim());
          }
        }
      }

      const bucket = this.getOrCreateVersionBucket(
        versionsByQuestion,
        qId,
        histVersion,
        histType,
        row.sampleTitle ? String(row.sampleTitle) : null,
        row.sampleRules && typeof row.sampleRules === 'object' ? row.sampleRules : null
      );
      bucket.textAnswersCount = Number(row.textAnswersCount) || 0;
      bucket.textTotalLength = Number(row.textTotalLength) || 0;
      bucket.yesCount = Number(row.yesCount) || 0;
      bucket.noCount = Number(row.noCount) || 0;
    }

    // 2. Rating scale and score distribution aggregation
    if (hasRating) {
      const ratingRows = await (tx as any).$queryRaw<any[]>`
        WITH deduped_answers AS (
          SELECT DISTINCT ON (a."questionId", a."responseId")
            a."questionId",
            COALESCE(NULLIF(a."questionType", ''), q."questionType") AS "histType",
            a."questionVersionSnapshot",
            a."validationRulesSnapshot",
            a."numberValue"
          FROM "FeedbackAnswer" a
          JOIN "FeedbackResponse" r ON r.id = a."responseId"
          JOIN "FormQuestion" q ON q.id = a."questionId"
          WHERE r."companyId" = ${companyId}::uuid
            AND r."formId" = ${formId}::uuid
            AND q."formId" = ${formId}::uuid
            AND r."submittedAt" >= ${effectiveStart}
            AND r."submittedAt" <= ${effectiveEnd}
          ORDER BY a."questionId", a."responseId", a."createdAt" ASC, a."id" ASC
        ),
        rating_json_checked AS (
          SELECT
            d."questionId",
            d."questionVersionSnapshot",
            d."histType",
            d."numberValue",
            CASE
              WHEN jsonb_typeof(d."validationRulesSnapshot") = 'object' THEN
                CASE
                  WHEN jsonb_typeof(d."validationRulesSnapshot"->'maxRating') = 'number'
                    THEN (d."validationRulesSnapshot"->>'maxRating')::numeric
                  ELSE NULL
                END
              ELSE NULL
            END AS "maxNum",
            CASE
              WHEN jsonb_typeof(d."validationRulesSnapshot") = 'object' THEN
                CASE
                  WHEN jsonb_typeof(d."validationRulesSnapshot"->'minRating') = 'number'
                    THEN (d."validationRulesSnapshot"->>'minRating')::numeric
                  ELSE NULL
                END
              ELSE NULL
            END AS "minNum",
            CASE
              WHEN jsonb_typeof(d."validationRulesSnapshot") = 'object' THEN
                CASE
                  WHEN d."validationRulesSnapshot"->'minRating' IS NULL THEN true
                  WHEN jsonb_typeof(d."validationRulesSnapshot"->'minRating') = 'null' THEN true
                  ELSE false
                END
              ELSE false
            END AS "isMinOmitted"
          FROM deduped_answers d
          WHERE d."histType" IN ('RATING', 'CSAT', 'NPS', 'LIKERT_SCALE')
        ),
        rating_bounds_checked AS (
          SELECT
            c."questionId",
            c."questionVersionSnapshot",
            c."histType",
            c."numberValue",
            CASE
              WHEN c."maxNum" IS NOT NULL THEN
                CASE
                  WHEN ABS(c."maxNum") <= 10000 AND TRUNC(c."maxNum") = c."maxNum" THEN
                    CASE
                      WHEN c."minNum" IS NOT NULL THEN
                        CASE
                          WHEN ABS(c."minNum") <= 10000
                               AND TRUNC(c."minNum") = c."minNum"
                               AND c."minNum" < c."maxNum"
                            THEN c."minNum"::int
                          ELSE NULL
                        END
                      WHEN c."isMinOmitted" THEN
                        CASE
                          WHEN c."maxNum" > 1 THEN 1
                          ELSE NULL
                        END
                      ELSE NULL
                    END
                  ELSE NULL
                END
              ELSE NULL
            END AS "minRating",
            CASE
              WHEN c."maxNum" IS NOT NULL THEN
                CASE
                  WHEN ABS(c."maxNum") <= 10000 AND TRUNC(c."maxNum") = c."maxNum" THEN
                    CASE
                      WHEN c."minNum" IS NOT NULL THEN
                        CASE
                          WHEN ABS(c."minNum") <= 10000
                               AND TRUNC(c."minNum") = c."minNum"
                               AND c."minNum" < c."maxNum"
                            THEN c."maxNum"::int
                          ELSE NULL
                        END
                      WHEN c."isMinOmitted" THEN
                        CASE
                          WHEN c."maxNum" > 1 THEN c."maxNum"::int
                          ELSE NULL
                        END
                      ELSE NULL
                    END
                  ELSE NULL
                END
              ELSE NULL
            END AS "maxRating"
          FROM rating_json_checked c
        ),
        rating_valid_values AS (
          SELECT
            b."questionId",
            b."questionVersionSnapshot",
            b."histType",
            b."minRating",
            b."maxRating",
            CASE
              WHEN b."minRating" IS NOT NULL AND b."maxRating" IS NOT NULL AND b."numberValue" IS NOT NULL THEN
                CASE
                  WHEN b."numberValue"::text NOT IN ('NaN', 'Infinity', '-Infinity') THEN
                    CASE
                      WHEN b."numberValue" >= b."minRating" AND b."numberValue" <= b."maxRating" THEN
                        CASE
                          WHEN ABS(b."numberValue" - ROUND(b."numberValue")) < 0.001 THEN b."numberValue"
                          ELSE NULL
                        END
                      ELSE NULL
                    END
                  ELSE NULL
                END
              ELSE NULL
            END AS "validNumber"
          FROM rating_bounds_checked b
        )
        SELECT
          v."questionId",
          v."questionVersionSnapshot",
          v."histType",
          v."minRating",
          v."maxRating",
          ROUND(v."validNumber")::int AS score,
          COUNT(*)::int AS count,
          SUM(v."validNumber")::float AS sum
        FROM rating_valid_values v
        WHERE v."validNumber" IS NOT NULL
        GROUP BY 1, 2, 3, 4, 5, 6
        ORDER BY 1, 2 ASC NULLS LAST, 3, 4, 5, 6
      `;

      for (const row of ratingRows) {
        const qId = String(row.questionId);
        const histType = String(row.histType) as QuestionType;
        const histVersion =
          row.questionVersionSnapshot !== null && row.questionVersionSnapshot !== undefined
            ? Number(row.questionVersionSnapshot)
            : null;
        const bucket = this.getOrCreateVersionBucket(
          versionsByQuestion,
          qId,
          histVersion,
          histType
        );
        this.addScaleScoreToMap(
          bucket.ratingScalesMap,
          Number(row.minRating),
          Number(row.maxRating),
          Number(row.score),
          Number(row.count) || 0,
          Number(row.sum) || 0
        );
      }
    }

    // 3. Single-choice aggregation
    if (hasSingleChoice) {
      const singleChoiceRows = await (tx as any).$queryRaw<any[]>`
        WITH deduped_answers AS (
          SELECT DISTINCT ON (a."questionId", a."responseId")
            a."questionId",
            COALESCE(NULLIF(a."questionType", ''), q."questionType") AS "histType",
            a."questionVersionSnapshot",
            a."selectedOptionValue",
            a."selectedOptionLabel",
            a."textValue"
          FROM "FeedbackAnswer" a
          JOIN "FeedbackResponse" r ON r.id = a."responseId"
          JOIN "FormQuestion" q ON q.id = a."questionId"
          WHERE r."companyId" = ${companyId}::uuid
            AND r."formId" = ${formId}::uuid
            AND q."formId" = ${formId}::uuid
            AND r."submittedAt" >= ${effectiveStart}
            AND r."submittedAt" <= ${effectiveEnd}
          ORDER BY a."questionId", a."responseId", a."createdAt" ASC, a."id" ASC
        )
        SELECT
          d."questionId",
          d."questionVersionSnapshot",
          d."histType",
          COALESCE(NULLIF(d."selectedOptionValue", ''), NULLIF(BTRIM(d."textValue", E' \t\r\n'), '')) AS "optionValue",
          NULLIF(d."selectedOptionLabel", '') AS "optionLabel",
          COUNT(*)::int AS count
        FROM deduped_answers d
        WHERE d."histType" = 'SINGLE_CHOICE'
          AND COALESCE(NULLIF(d."selectedOptionValue", ''), NULLIF(BTRIM(d."textValue", E' \t\r\n'), '')) IS NOT NULL
        GROUP BY 1, 2, 3, 4, 5
        ORDER BY 1, 2 ASC NULLS LAST, 3, 4, 5 NULLS FIRST
      `;

      for (const row of singleChoiceRows) {
        const qId = String(row.questionId);
        const histType = String(row.histType) as QuestionType;
        const histVersion =
          row.questionVersionSnapshot !== null && row.questionVersionSnapshot !== undefined
            ? Number(row.questionVersionSnapshot)
            : null;
        const bucket = this.getOrCreateVersionBucket(
          versionsByQuestion,
          qId,
          histVersion,
          histType
        );
        const count = Number(row.count) || 0;
        const optVal = String(row.optionValue);
        const optLabel = row.optionLabel ? String(row.optionLabel) : null;
        this.addChoiceCountToMap(bucket.choiceCountsMap, optVal, optLabel, count);
        bucket.choiceRespondents += count;
      }
    }

    // 4. Multiple-choice safe JSONB flattening + per-respondent deduplication + distinct respondent counts
    if (hasMultiChoice) {
      const multiChoiceRows = await (tx as any).$queryRaw<any[]>`
        WITH deduped_answers AS (
          SELECT DISTINCT ON (a."questionId", a."responseId")
            a."questionId",
            a."responseId",
            COALESCE(NULLIF(a."questionType", ''), q."questionType") AS "histType",
            a."questionVersionSnapshot",
            a."selectedOptions",
            a."jsonValue",
            a."textValue"
          FROM "FeedbackAnswer" a
          JOIN "FeedbackResponse" r ON r.id = a."responseId"
          JOIN "FormQuestion" q ON q.id = a."questionId"
          WHERE r."companyId" = ${companyId}::uuid
            AND r."formId" = ${formId}::uuid
            AND q."formId" = ${formId}::uuid
            AND r."submittedAt" >= ${effectiveStart}
            AND r."submittedAt" <= ${effectiveEnd}
          ORDER BY a."questionId", a."responseId", a."createdAt" ASC, a."id" ASC
        ),
        mc_safe_arrays AS (
          SELECT
            d."questionId",
            d."questionVersionSnapshot",
            d."histType",
            d."responseId",
            d."textValue",
            CASE
              WHEN jsonb_typeof(d."selectedOptions") = 'array' THEN
                CASE
                  WHEN jsonb_array_length(d."selectedOptions") > 0 THEN d."selectedOptions"
                  ELSE NULL
                END
              ELSE NULL
            END AS "safeSelectedOptions",
            CASE
              WHEN jsonb_typeof(d."jsonValue") = 'array' THEN
                CASE
                  WHEN jsonb_array_length(d."jsonValue") > 0 THEN d."jsonValue"
                  ELSE NULL
                END
              ELSE NULL
            END AS "safeJsonValue"
          FROM deduped_answers d
          WHERE d."histType" = 'MULTIPLE_CHOICE'
        ),
        mc_json_elements AS (
          SELECT
            s."questionId",
            s."questionVersionSnapshot",
            s."histType",
            s."responseId",
            e.ord,
            CASE
              WHEN jsonb_typeof(e.elem) = 'string'
                THEN NULLIF(BTRIM(e.elem #>> '{}', E' \t\r\n'), '')
              WHEN jsonb_typeof(e.elem) = 'object' THEN
                CASE
                  WHEN jsonb_typeof(e.elem->'value') = 'string'
                    THEN NULLIF(BTRIM(e.elem->>'value', E' \t\r\n'), '')
                  ELSE NULL
                END
              ELSE NULL
            END AS "optionValue",
            CASE
              WHEN jsonb_typeof(e.elem) = 'string'
                THEN NULLIF(BTRIM(e.elem #>> '{}', E' \t\r\n'), '')
              WHEN jsonb_typeof(e.elem) = 'object' THEN
                CASE
                  WHEN jsonb_typeof(e.elem->'label') = 'string'
                    THEN NULLIF(BTRIM(e.elem->>'label', E' \t\r\n'), '')
                  ELSE NULL
                END
              ELSE NULL
            END AS "optionLabel"
          FROM mc_safe_arrays s
          CROSS JOIN LATERAL jsonb_array_elements(
            COALESCE(s."safeSelectedOptions", s."safeJsonValue", '[]'::jsonb)
          ) WITH ORDINALITY AS e(elem, ord)
        ),
        mc_text_elements AS (
          SELECT
            s."questionId",
            s."questionVersionSnapshot",
            s."histType",
            s."responseId",
            t.ord,
            NULLIF(BTRIM(t.part, E' \t\r\n'), '') AS "optionValue",
            NULLIF(BTRIM(t.part, E' \t\r\n'), '') AS "optionLabel"
          FROM mc_safe_arrays s
          CROSS JOIN LATERAL unnest(string_to_array(s."textValue", ',')) WITH ORDINALITY AS t(part, ord)
          WHERE s."safeSelectedOptions" IS NULL
            AND s."safeJsonValue" IS NULL
            AND s."textValue" IS NOT NULL
            AND BTRIM(s."textValue", E' \t\r\n') <> ''
        ),
        mc_deduped_per_respondent AS (
          SELECT DISTINCT ON ("questionId", "responseId", "optionValue")
            "questionId",
            "questionVersionSnapshot",
            "histType",
            "responseId",
            "optionValue",
            "optionLabel"
          FROM (
            SELECT * FROM mc_json_elements WHERE "optionValue" IS NOT NULL
            UNION ALL
            SELECT * FROM mc_text_elements WHERE "optionValue" IS NOT NULL
          ) combined
          ORDER BY "questionId", "responseId", "optionValue", ord ASC
        )
        SELECT
          "questionId",
          "questionVersionSnapshot",
          "histType",
          "optionValue",
          "optionLabel",
          COUNT(*)::int AS count,
          COUNT(DISTINCT "responseId")::int AS "distinctRespondents"
        FROM mc_deduped_per_respondent
        GROUP BY GROUPING SETS (
          ("questionId", "questionVersionSnapshot", "histType", "optionValue", "optionLabel"),
          ("questionId", "questionVersionSnapshot", "histType")
        )
        ORDER BY 1, 2 ASC NULLS LAST, 3, 4 NULLS FIRST, 5 NULLS FIRST
      `;

      for (const row of multiChoiceRows) {
        const qId = String(row.questionId);
        const histType = String(row.histType) as QuestionType;
        const histVersion =
          row.questionVersionSnapshot !== null && row.questionVersionSnapshot !== undefined
            ? Number(row.questionVersionSnapshot)
            : null;
        const bucket = this.getOrCreateVersionBucket(
          versionsByQuestion,
          qId,
          histVersion,
          histType
        );
        if (row.optionValue === null || row.optionValue === undefined) {
          bucket.choiceRespondents = Number(row.distinctRespondents) || 0;
        } else {
          const optVal = String(row.optionValue);
          const optLabel = row.optionLabel ? String(row.optionLabel) : null;
          const count = Number(row.count) || 0;
          this.addChoiceCountToMap(bucket.choiceCountsMap, optVal, optLabel, count);
        }
      }
    }

    return { titlesByQuestion, versionsByQuestion };
  }

  private extractNormalizedMultiChoiceSelections(ans: {
    selectedOptions?: unknown;
    jsonValue?: unknown;
    textValue?: string | null;
  }): Array<{ label: string | null; value: string }> {
    const rawArray =
      Array.isArray(ans.selectedOptions) && ans.selectedOptions.length > 0
        ? ans.selectedOptions
        : Array.isArray(ans.jsonValue) && ans.jsonValue.length > 0
          ? ans.jsonValue
          : null;

    const extracted: Array<{ label: string | null; value: string }> = [];
    if (rawArray) {
      for (const it of rawArray) {
        if (typeof it === 'string') {
          const v = it.trim();
          if (v !== '') extracted.push({ label: v, value: v });
        } else if (it && typeof it === 'object' && !Array.isArray(it)) {
          const rawVal = (it as any).value;
          const rawLbl = (it as any).label;
          if (typeof rawVal === 'string' && rawVal.trim() !== '') {
            const val = rawVal.trim();
            const lbl =
              typeof rawLbl === 'string' && rawLbl.trim() !== '' ? rawLbl.trim() : null;
            extracted.push({ label: lbl, value: val });
          }
        }
      }
    } else if (typeof ans.textValue === 'string' && ans.textValue.trim() !== '') {
      for (const part of ans.textValue.split(',')) {
        const v = part.trim();
        if (v !== '') extracted.push({ label: v, value: v });
      }
    }

    const seen = new Set<string>();
    const deduped: Array<{ label: string | null; value: string }> = [];
    for (const item of extracted) {
      if (!seen.has(item.value)) {
        seen.add(item.value);
        deduped.push(item);
      }
    }
    return deduped;
  }

  /**
   * In-memory fallback for Vitest unit tests when PostgreSQL is unavailable.
   * Mirrors the exact deduplication, version grouping, and JSONB sanitization rules of the SQL path.
   */
  private async aggregateQuestionMetricsInMemory(
    tx: PrismaService,
    responseWhere: any,
    questions: any[]
  ): Promise<QuestionAggData> {
    const titlesByQuestion = new Map<string, Set<string>>();
    const versionsByQuestion = new Map<string, Map<string, QuestionVersionAggBucket>>();

    const questionMap = new Map<string, any>(questions.map((q) => [q.id, q]));

    const answers = await tx.feedbackAnswer.findMany({
      where: {
        response: responseWhere,
      },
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
      },
    });

    // Deterministic ordering matching SQL: questionId, responseId, createdAt ASC, id ASC
    const sortedAnswers = [...answers].sort((a: any, b: any) => {
      const qCmp = String(a.questionId).localeCompare(String(b.questionId));
      if (qCmp !== 0) return qCmp;
      const rCmp = String(a.responseId).localeCompare(String(b.responseId));
      if (rCmp !== 0) return rCmp;
      const tA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      if (tA !== tB) return tA - tB;
      return String(a.id).localeCompare(String(b.id));
    });

    const seenPair = new Set<string>();

    for (const ans of sortedAnswers) {
      const q = questionMap.get(ans.questionId);
      if (!q) continue;

      const pairKey = `${ans.questionId}:${ans.responseId}`;
      if (seenPair.has(pairKey)) continue;
      seenPair.add(pairKey);

      const histType = ((ans.questionType && String(ans.questionType).trim()) ||
        q.questionType) as QuestionType;
      const histVersion = ans.questionVersionSnapshot ?? null;

      if (ans.questionTitle && typeof ans.questionTitle === 'string' && ans.questionTitle.trim() !== '') {
        let titleSet = titlesByQuestion.get(q.id);
        if (!titleSet) {
          titleSet = new Set();
          titlesByQuestion.set(q.id, titleSet);
        }
        titleSet.add(ans.questionTitle.trim());
      }

      const snapshotRules =
        ans.validationRulesSnapshot &&
        typeof ans.validationRulesSnapshot === 'object' &&
        !Array.isArray(ans.validationRulesSnapshot)
          ? (ans.validationRulesSnapshot as Record<string, unknown>)
          : null;

      const bucket = this.getOrCreateVersionBucket(
        versionsByQuestion,
        q.id,
        histVersion,
        histType,
        ans.questionTitle && ans.questionTitle.trim() !== '' ? ans.questionTitle.trim() : null,
        snapshotRules
      );

      if (!bucket.questionTitle && ans.questionTitle && ans.questionTitle.trim() !== '') {
        bucket.questionTitle = ans.questionTitle.trim();
      }
      if (!bucket.validationRules && snapshotRules) {
        bucket.validationRules = snapshotRules;
      }

      if (histType === 'SHORT_TEXT' || histType === 'LONG_TEXT') {
        if (typeof ans.textValue === 'string' && ans.textValue.trim() !== '') {
          bucket.textAnswersCount++;
          bucket.textTotalLength += ans.textValue.trim().length;
        }
      } else if (['RATING', 'CSAT', 'NPS', 'LIKERT_SCALE'].includes(histType)) {
        const sc = this.resolveAnswerRatingScale(ans);
        if (sc.verified && this.isValidRatingValue(ans.numberValue, sc.minRating, sc.maxRating)) {
          this.addScaleScoreToMap(
            bucket.ratingScalesMap,
            sc.minRating,
            sc.maxRating,
            Math.round(ans.numberValue!),
            1,
            ans.numberValue!
          );
        }
      } else if (histType === 'SINGLE_CHOICE') {
        const optVal =
          (typeof ans.selectedOptionValue === 'string' && ans.selectedOptionValue !== ''
            ? ans.selectedOptionValue
            : null) ||
          (typeof ans.textValue === 'string' && ans.textValue.trim() !== ''
            ? ans.textValue.trim()
            : null);
        if (optVal) {
          const optLabel =
            typeof ans.selectedOptionLabel === 'string' && ans.selectedOptionLabel !== ''
              ? ans.selectedOptionLabel
              : null;
          this.addChoiceCountToMap(bucket.choiceCountsMap, optVal, optLabel, 1);
          bucket.choiceRespondents++;
        }
      } else if (histType === 'MULTIPLE_CHOICE') {
        const selections = this.extractNormalizedMultiChoiceSelections(ans);
        if (selections.length > 0) {
          bucket.choiceRespondents++;
          for (const sel of selections) {
            this.addChoiceCountToMap(bucket.choiceCountsMap, sel.value, sel.label, 1);
          }
        }
      } else if (histType === 'YES_NO') {
        if (ans.booleanValue === true) {
          bucket.yesCount++;
        } else if (ans.booleanValue === false) {
          bucket.noCount++;
        } else if (typeof ans.textValue === 'string') {
          const val = ans.textValue.trim().toLowerCase();
          if (val === 'yes' || val === 'true') {
            bucket.yesCount++;
          } else if (val === 'no' || val === 'false') {
            bucket.noCount++;
          }
        }
      }
    }

    return { titlesByQuestion, versionsByQuestion };
  }

  private buildRatingScalesArray(scalesMap: Map<string, QuestionVersionScaleAgg>): RatingScaleBreakdown[] {
    return Array.from(scalesMap.values()).map((s) => {
      const avg = s.count > 0 ? Math.round((s.sum / s.count) * 100) / 100 : 0;
      const distribution: RatingScoreDistribution[] = [];
      for (let r = s.minRating; r <= s.maxRating; r++) {
        const cnt = s.distMap.get(r) || 0;
        const pct = s.count > 0 ? Math.round((cnt / s.count) * 10000) / 100 : 0;
        distribution.push({ rating: r, count: cnt, percentage: pct });
      }
      return {
        minRating: s.minRating,
        maxRating: s.maxRating,
        averageRating: avg,
        count: s.count,
        distribution,
      };
    });
  }

  private buildZeroRatingMetrics(
    questionType: QuestionType,
    rules: any
  ): { averageRating: number; scale: { minRating: number; maxRating: number }; distribution: RatingScoreDistribution[] } {
    const qMin = typeof rules?.minRating === 'number' ? rules.minRating : questionType === 'NPS' ? 0 : 1;
    const qMax = typeof rules?.maxRating === 'number' ? rules.maxRating : questionType === 'NPS' ? 10 : 5;
    const distribution: RatingScoreDistribution[] = [];
    for (let r = qMin; r <= qMax; r++) {
      distribution.push({ rating: r, count: 0, percentage: 0 });
    }
    return {
      averageRating: 0,
      scale: { minRating: qMin, maxRating: qMax },
      distribution,
    };
  }

  private buildChoiceOptionsFromAgg(
    qOptions: any[] | undefined,
    choiceCountsMap: Map<string, Map<string | null, number>>,
    denominator: number
  ): ChoiceOptionAnalytics[] {
    const optionsMap = new Map<
      string,
      { label: string; value: string; count: number; historicalLabels: Set<string> }
    >();

    if (qOptions && Array.isArray(qOptions)) {
      for (const opt of qOptions) {
        optionsMap.set(opt.value, {
          label: opt.label,
          value: opt.value,
          count: 0,
          historicalLabels: new Set(),
        });
      }
    }

    for (const [optVal, labelCounts] of choiceCountsMap.entries()) {
      if (!optionsMap.has(optVal)) {
        let fallbackLabel = optVal;
        for (const lbl of labelCounts.keys()) {
          if (lbl) {
            fallbackLabel = lbl;
            break;
          }
        }
        optionsMap.set(optVal, {
          label: fallbackLabel,
          value: optVal,
          count: 0,
          historicalLabels: new Set(),
        });
      }
      const entry = optionsMap.get(optVal)!;
      for (const [lbl, cnt] of labelCounts.entries()) {
        entry.count += cnt;
        if (lbl && lbl !== entry.label) {
          entry.historicalLabels.add(lbl);
        }
      }
    }

    return Array.from(optionsMap.values()).map((opt) => ({
      label: opt.label,
      value: opt.value,
      count: opt.count,
      percentage: denominator > 0 ? Math.round((opt.count / denominator) * 10000) / 100 : 0,
      historicalLabels:
        opt.historicalLabels.size > 0 ? Array.from(opt.historicalLabels) : undefined,
    }));
  }

  private buildQuestionAnalyticsItem(
    q: any,
    aggData: QuestionAggData,
    totalResponses: number
  ): QuestionAnalyticsItem {
    const titlesSet = aggData.titlesByQuestion.get(q.id);
    const historicalTitles = titlesSet
      ? Array.from(titlesSet).filter((t) => t !== q.title)
      : [];

    const versionBucketsMap = aggData.versionsByQuestion.get(q.id);
    const versionBuckets = versionBucketsMap ? Array.from(versionBucketsMap.values()) : [];

    // 1. Build isolated historical version breakdown
    const versions: QuestionVersionAnalytics[] = versionBuckets.map((bucket) => {
      const histType = bucket.questionType;
      let answered = 0;

      const vItem: QuestionVersionAnalytics = {
        version: bucket.version,
        questionType: histType,
        questionTitle: bucket.questionTitle || q.title,
        validationRules: bucket.validationRules,
        totalAnswers: 0,
        answeredRespondents: 0,
      };

      if (histType === 'SHORT_TEXT' || histType === 'LONG_TEXT') {
        answered = bucket.textAnswersCount;
        vItem.textMetrics = {
          textAnswersCount: answered,
          averageLength:
            answered > 0 ? Math.round((bucket.textTotalLength / answered) * 10) / 10 : 0,
        };
      } else if (['RATING', 'CSAT', 'NPS', 'LIKERT_SCALE'].includes(histType)) {
        const vRatingScalesList = this.buildRatingScalesArray(bucket.ratingScalesMap);
        answered = vRatingScalesList.reduce((acc, s) => acc + s.count, 0);
        if (vRatingScalesList.length > 0) {
          vItem.ratingScales = vRatingScalesList;
        }
        if (vRatingScalesList.length === 1) {
          const single = vRatingScalesList[0];
          vItem.ratingMetrics = {
            averageRating: single.averageRating,
            scale: { minRating: single.minRating, maxRating: single.maxRating },
            distribution: single.distribution,
          };
        } else if (vRatingScalesList.length === 0) {
          vItem.ratingMetrics = this.buildZeroRatingMetrics(histType, bucket.validationRules);
        }
      } else if (histType === 'SINGLE_CHOICE' || histType === 'MULTIPLE_CHOICE') {
        answered = bucket.choiceRespondents;
        vItem.choiceMetrics = {
          options: this.buildChoiceOptionsFromAgg(q.options, bucket.choiceCountsMap, answered),
        };
      } else if (histType === 'YES_NO') {
        answered = bucket.yesCount + bucket.noCount;
        vItem.yesNoMetrics = {
          yesCount: bucket.yesCount,
          noCount: bucket.noCount,
          yesPercentage:
            answered > 0 ? Math.round((bucket.yesCount / answered) * 10000) / 100 : 0,
          noPercentage:
            answered > 0 ? Math.round((bucket.noCount / answered) * 10000) / 100 : 0,
        };
      }

      vItem.totalAnswers = answered;
      vItem.answeredRespondents = answered;
      return vItem;
    });

    // 2. Build top-level summary strictly isolated to answers matching BOTH current q.questionType AND current q.version
    const currentVersion =
      typeof q.version === 'number' && Number.isInteger(q.version) ? q.version : null;
    const currentTypeBuckets =
      currentVersion !== null
        ? versionBuckets.filter(
            (b) =>
              b.questionType === q.questionType &&
              b.version !== null &&
              b.version === currentVersion
          )
        : [];
    let totalAnswers = 0;

    const item: QuestionAnalyticsItem = {
      questionId: q.id,
      questionTitle: q.title,
      historicalTitles: historicalTitles.length > 0 ? historicalTitles : undefined,
      questionType: q.questionType as QuestionType,
      isRequired: q.isRequired,
      orderIndex: q.orderIndex,
      totalAnswers: 0,
      responseRate: 0,
      versions: versions.length > 0 ? versions : undefined,
    };

    switch (q.questionType) {
      case 'SHORT_TEXT':
      case 'LONG_TEXT': {
        let validTextCount = 0;
        let totalLength = 0;
        for (const b of currentTypeBuckets) {
          validTextCount += b.textAnswersCount;
          totalLength += b.textTotalLength;
        }
        totalAnswers = validTextCount;
        item.textMetrics = {
          textAnswersCount: validTextCount,
          averageLength:
            validTextCount > 0 ? Math.round((totalLength / validTextCount) * 10) / 10 : 0,
        };
        break;
      }

      case 'RATING':
      case 'CSAT':
      case 'NPS':
      case 'LIKERT_SCALE': {
        const mergedScalesMap = new Map<string, QuestionVersionScaleAgg>();
        for (const b of currentTypeBuckets) {
          for (const s of b.ratingScalesMap.values()) {
            for (const [score, cnt] of s.distMap.entries()) {
              if (cnt > 0) {
                this.addScaleScoreToMap(
                  mergedScalesMap,
                  s.minRating,
                  s.maxRating,
                  score,
                  cnt,
                  0
                );
              }
            }
            const target = mergedScalesMap.get(`${s.minRating}-${s.maxRating}`);
            if (target) {
              target.sum += s.sum;
            }
          }
        }
        const ratingScalesList = this.buildRatingScalesArray(mergedScalesMap);
        totalAnswers = ratingScalesList.reduce((acc, s) => acc + s.count, 0);

        if (ratingScalesList.length > 0) {
          item.ratingScales = ratingScalesList;
        }
        if (ratingScalesList.length === 1) {
          const single = ratingScalesList[0];
          item.ratingMetrics = {
            averageRating: single.averageRating,
            scale: { minRating: single.minRating, maxRating: single.maxRating },
            distribution: single.distribution,
          };
        } else if (ratingScalesList.length === 0) {
          item.ratingMetrics = this.buildZeroRatingMetrics(
            q.questionType as QuestionType,
            q.validationRules
          );
        }
        break;
      }

      case 'SINGLE_CHOICE':
      case 'MULTIPLE_CHOICE': {
        const mergedChoiceMap = new Map<string, Map<string | null, number>>();
        let totalRespondents = 0;
        for (const b of currentTypeBuckets) {
          totalRespondents += b.choiceRespondents;
          for (const [optVal, labelCounts] of b.choiceCountsMap.entries()) {
            for (const [lbl, cnt] of labelCounts.entries()) {
              this.addChoiceCountToMap(mergedChoiceMap, optVal, lbl, cnt);
            }
          }
        }
        totalAnswers = totalRespondents;
        item.choiceMetrics = {
          options: this.buildChoiceOptionsFromAgg(q.options, mergedChoiceMap, totalAnswers),
        };
        break;
      }

      case 'YES_NO': {
        let yesCount = 0;
        let noCount = 0;
        for (const b of currentTypeBuckets) {
          yesCount += b.yesCount;
          noCount += b.noCount;
        }
        totalAnswers = yesCount + noCount;
        item.yesNoMetrics = {
          yesCount,
          noCount,
          yesPercentage:
            totalAnswers > 0 ? Math.round((yesCount / totalAnswers) * 10000) / 100 : 0,
          noPercentage:
            totalAnswers > 0 ? Math.round((noCount / totalAnswers) * 10000) / 100 : 0,
        };
        break;
      }
    }

    item.totalAnswers = totalAnswers;
    item.responseRate =
      totalResponses > 0 ? Math.round((totalAnswers / totalResponses) * 10000) / 100 : 0;

    return item;
  }

  /**
   * 5. GET /analytics/forms
   * Paginated company forms directory with complete database-side filtering, sorting,
   * pagination, aggregation, and scale-aware rating calculations for the selected page only.
   */
  async getFormsAnalytics(
    companyId: string,
    query: AnalyticsFormsQueryDto
  ): Promise<AnalyticsFormsResponse> {
    const parsed = analyticsFormsQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.errors[0]?.message || 'Invalid forms query');
    }

    return this.prisma.withTenantContext(companyId, undefined, async (tx) => {
      const page = Math.max(1, Number(query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(query.limit) || 10));
      const sortBy = query.sortBy || 'createdAt';
      const sortOrder = query.sortOrder || 'desc';
      const skip = (page - 1) * limit;

      const { effectiveStart, effectiveEnd } = this.resolveEffectiveDateRange(
        query.startDate,
        query.endDate
      );

      // Database-level filtering for forms
      const formWhere: any = { companyId };
      if (query.status) {
        formWhere.status = query.status;
      }
      if (query.search?.trim()) {
        const term = query.search.trim();
        formWhere.OR = [
          { title: { contains: term, mode: 'insensitive' } },
          { internalName: { contains: term, mode: 'insensitive' } },
        ];
      }

      let totalItems = 0;
      let sqlWhereClause: Prisma.Sql | null = null;

      if (!this.prisma.isInMemory) {
        const conditions: Prisma.Sql[] = [Prisma.sql`f."companyId" = ${companyId}::uuid`];
        if (query.status) {
          conditions.push(Prisma.sql`f.status = ${query.status}::"FormStatus"`);
        }
        if (query.search?.trim()) {
          const term = `%${query.search.trim()}%`;
          conditions.push(
            Prisma.sql`(f.title ILIKE ${term} OR f."internalName" ILIKE ${term})`
          );
        }
        sqlWhereClause = Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;

        const countRes = await (tx as any).$queryRaw<any[]>`
          SELECT COUNT(f.id)::int AS count
          FROM "FeedbackForm" f
          ${sqlWhereClause}
        `;
        totalItems = Number(countRes[0]?.count) || 0;
      } else {
        totalItems = await tx.feedbackForm.count({
          where: formWhere,
        });
      }

      if (totalItems === 0) {
        return {
          forms: [],
          pagination: {
            totalItems: 0,
            totalPages: 1,
            currentPage: page,
            limit,
          },
        };
      }

      let pageForms: Array<{
        id: string;
        title: string;
        slug: string;
        status: any;
        audienceType: any;
        anonymityMode: any;
        publishedAt: Date | null;
        createdAt: Date;
        responseCount: number;
        latestResponseAt: Date | null;
      }> = [];

      if (!this.prisma.isInMemory) {
        // Complete database-level pagination, aggregation & sorting under real PostgreSQL
        const whereClause = sqlWhereClause!;

        let sortCol: Prisma.Sql;
        switch (sortBy) {
          case 'responseCount':
            sortCol = Prisma.sql`"responseCount"`;
            break;
          case 'latestResponseAt':
            sortCol = Prisma.sql`"latestResponseAt"`;
            break;
          case 'title':
            sortCol = Prisma.sql`f.title`;
            break;
          case 'publishedAt':
            sortCol = Prisma.sql`f."publishedAt"`;
            break;
          default:
            sortCol = Prisma.sql`f."createdAt"`;
            break;
        }
        const sortDir =
          sortOrder === 'asc'
            ? Prisma.sql`ASC NULLS FIRST`
            : Prisma.sql`DESC NULLS LAST`;

        const rawResults = await (tx as any).$queryRaw<any[]>`
          SELECT 
            f.id,
            f.title,
            f.slug,
            f.status,
            f."audienceType",
            f."anonymityMode",
            f."publishedAt",
            f."createdAt",
            COUNT(r.id)::int AS "responseCount",
            MAX(r."submittedAt") AS "latestResponseAt"
          FROM "FeedbackForm" f
          LEFT JOIN "FeedbackResponse" r 
            ON r."formId" = f.id 
            AND r."companyId" = f."companyId"
            AND r."submittedAt" >= ${effectiveStart} 
            AND r."submittedAt" <= ${effectiveEnd}
          ${whereClause}
          GROUP BY f.id, f.title, f.slug, f.status, f."audienceType", f."anonymityMode", f."publishedAt", f."createdAt"
          ORDER BY ${sortCol} ${sortDir}, f.id ASC
          LIMIT ${limit} OFFSET ${skip}
        `;

        pageForms = rawResults.map((r: any) => ({
          id: r.id,
          title: r.title,
          slug: r.slug,
          status: r.status,
          audienceType: r.audienceType,
          anonymityMode: r.anonymityMode,
          publishedAt: r.publishedAt ? new Date(r.publishedAt) : null,
          createdAt: new Date(r.createdAt),
          responseCount: Number(r.responseCount) || 0,
          latestResponseAt: r.latestResponseAt ? new Date(r.latestResponseAt) : null,
        }));
      } else {
        // In-memory test mock: aggregate response metrics per matching form, sort, and slice page
        const allForms = await tx.feedbackForm.findMany({
          where: formWhere,
          select: {
            id: true,
            title: true,
            slug: true,
            status: true,
            audienceType: true,
            anonymityMode: true,
            publishedAt: true,
            createdAt: true,
          },
        });

        // Group responses by formId for candidate forms
        const formIds = allForms.map((f) => f.id);
        const grouped = await (tx.feedbackResponse as any).groupBy({
          by: ['formId'],
          where: {
            companyId,
            formId: { in: formIds },
            submittedAt: {
              gte: effectiveStart,
              lte: effectiveEnd,
            },
          },
          _count: { id: true },
          _max: { submittedAt: true },
        });

        const respMap = new Map<string, { count: number; maxDate: Date | null }>();
        for (const g of grouped) {
          respMap.set(g.formId, {
            count: g._count?.id || g._count?._all || 0,
            maxDate: g._max?.submittedAt ? new Date(g._max.submittedAt) : null,
          });
        }

        const enriched = allForms.map((f) => {
          const r = respMap.get(f.id);
          return {
            id: f.id,
            title: f.title,
            slug: f.slug,
            status: f.status,
            audienceType: f.audienceType,
            anonymityMode: f.anonymityMode,
            publishedAt: f.publishedAt ? new Date(f.publishedAt) : null,
            createdAt: new Date(f.createdAt),
            responseCount: r ? r.count : 0,
            latestResponseAt: r ? r.maxDate : null,
          };
        });

        // Deterministic sort with form ID tie-breaker
        enriched.sort((a, b) => {
          let cmp = 0;
          switch (sortBy) {
            case 'responseCount':
              cmp = a.responseCount - b.responseCount;
              break;
            case 'latestResponseAt': {
              const tA = a.latestResponseAt ? a.latestResponseAt.getTime() : 0;
              const tB = b.latestResponseAt ? b.latestResponseAt.getTime() : 0;
              cmp = tA - tB;
              break;
            }
            case 'title':
              cmp = a.title.localeCompare(b.title);
              break;
            case 'publishedAt': {
              const pA = a.publishedAt ? a.publishedAt.getTime() : 0;
              const pB = b.publishedAt ? b.publishedAt.getTime() : 0;
              cmp = pA - pB;
              break;
            }
            default:
              cmp = a.createdAt.getTime() - b.createdAt.getTime();
              break;
          }
          if (cmp === 0) {
            cmp = a.id.localeCompare(b.id);
          }
          return sortOrder === 'desc' ? -cmp : cmp;
        });

        pageForms = enriched.slice(skip, skip + limit);
      }

      // Calculate scale-aware rating summaries for the SELECTED PAGE ONLY!
      const pageFormIds = pageForms.map((f) => f.id);
      const formRatingMap = new Map<
        string,
        Map<string, { min: number; max: number; count: number; sum: number; distMap: Map<number, number> }>
      >();

      for (const pf of pageForms) {
        formRatingMap.set(pf.id, new Map());
      }

      if (pageFormIds.length > 0) {
        if (!this.prisma.isInMemory) {
          // Database-level grouping for rating answers on page forms
          const rawRatingAgg = await (tx as any).$queryRaw<any[]>`
            SELECT 
              r."formId",
              (a."validationRulesSnapshot"->>'minRating')::int AS "minRating",
              (a."validationRulesSnapshot"->>'maxRating')::int AS "maxRating",
              ROUND(a."numberValue")::int AS score,
              COUNT(*)::int AS count,
              SUM(a."numberValue")::float AS sum
            FROM "FeedbackAnswer" a
            JOIN "FeedbackResponse" r ON r.id = a."responseId"
            WHERE r."companyId" = ${companyId}::uuid
              AND r."formId" IN (${Prisma.join(pageFormIds.map((id) => Prisma.sql`${id}::uuid`))})
              AND r."submittedAt" >= ${effectiveStart}
              AND r."submittedAt" <= ${effectiveEnd}
              AND a."questionType" IN ('RATING', 'CSAT', 'NPS', 'LIKERT_SCALE')
              AND a."validationRulesSnapshot" IS NOT NULL
              AND a."validationRulesSnapshot" ? 'minRating'
              AND a."validationRulesSnapshot" ? 'maxRating'
              AND a."numberValue" IS NOT NULL
              AND a."numberValue" >= (a."validationRulesSnapshot"->>'minRating')::numeric
              AND a."numberValue" <= (a."validationRulesSnapshot"->>'maxRating')::numeric
            GROUP BY 1, 2, 3, 4
            ORDER BY 1, 2, 3, 4
          `;

          for (const row of rawRatingAgg) {
            const fId = row.formId;
            const minRating = Number(row.minRating);
            const maxRating = Number(row.maxRating);
            const score = Number(row.score);
            const count = Number(row.count) || 0;
            const sum = Number(row.sum) || 0;
            const scaleKey = `${minRating}-${maxRating}`;
            const scaleGroup = formRatingMap.get(fId);
            if (!scaleGroup) continue;

            if (!scaleGroup.has(scaleKey)) {
              const dist = new Map<number, number>();
              for (let r = minRating; r <= maxRating; r++) dist.set(r, 0);
              scaleGroup.set(scaleKey, {
                min: minRating,
                max: maxRating,
                count: 0,
                sum: 0,
                distMap: dist,
              });
            }

            const entry = scaleGroup.get(scaleKey)!;
            entry.count += count;
            entry.sum += sum;
            entry.distMap.set(score, (entry.distMap.get(score) || 0) + count);
          }
        } else {
          // Fallback for in-memory unit tests
          const ratingAnswers = await tx.feedbackAnswer.findMany({
            where: {
              response: {
                companyId,
                formId: { in: pageFormIds },
                submittedAt: {
                  gte: effectiveStart,
                  lte: effectiveEnd,
                },
              },
              questionType: { in: ['RATING', 'CSAT', 'NPS', 'LIKERT_SCALE'] },
            },
            select: {
              numberValue: true,
              validationRulesSnapshot: true,
              questionVersionSnapshot: true,
              response: {
                select: {
                  formId: true,
                },
              },
              question: {
                select: {
                  validationRules: true,
                },
              },
            },
          });

          for (const ans of ratingAnswers) {
            const fId = ans.response?.formId;
            if (!fId || !formRatingMap.has(fId)) continue;

            const scale = this.resolveAnswerRatingScale(ans);
            if (!scale.verified) continue;

            if (!this.isValidRatingValue(ans.numberValue, scale.minRating, scale.maxRating)) {
              continue;
            }

            const scaleKey = `${scale.minRating}-${scale.maxRating}`;
            const scaleGroup = formRatingMap.get(fId)!;

            if (!scaleGroup.has(scaleKey)) {
              const dist = new Map<number, number>();
              for (let r = scale.minRating; r <= scale.maxRating; r++) dist.set(r, 0);
              scaleGroup.set(scaleKey, {
                min: scale.minRating,
                max: scale.maxRating,
                count: 0,
                sum: 0,
                distMap: dist,
              });
            }

            const entry = scaleGroup.get(scaleKey)!;
            entry.count++;
            entry.sum += ans.numberValue!;
            const score = Math.round(ans.numberValue!);
            entry.distMap.set(score, (entry.distMap.get(score) || 0) + 1);
          }
        }
      }

      // Assemble final summaries
      const summaries: FormAnalyticsSummary[] = pageForms.map((pf) => {
        const scaleGroup = formRatingMap.get(pf.id)!;
        let averageRating: number | null = null;
        let ratingScale: { minRating: number; maxRating: number } | null = null;

        const ratingScales: RatingScaleBreakdown[] = Array.from(scaleGroup.values()).map((s) => {
          const avg = s.count > 0 ? Math.round((s.sum / s.count) * 100) / 100 : 0;
          const distribution: RatingScoreDistribution[] = [];
          for (let r = s.min; r <= s.max; r++) {
            const cnt = s.distMap.get(r) || 0;
            const pct = s.count > 0 ? Math.round((cnt / s.count) * 10000) / 100 : 0;
            distribution.push({ rating: r, count: cnt, percentage: pct });
          }
          return {
            minRating: s.min,
            maxRating: s.max,
            averageRating: avg,
            count: s.count,
            distribution,
          };
        });

        if (ratingScales.length === 1) {
          averageRating = ratingScales[0].averageRating;
          ratingScale = {
            minRating: ratingScales[0].minRating,
            maxRating: ratingScales[0].maxRating,
          };
        }

        return {
          formId: pf.id,
          title: pf.title,
          slug: pf.slug,
          status: pf.status,
          audienceType: pf.audienceType,
          anonymityMode: pf.anonymityMode,
          publishedAt: pf.publishedAt ? pf.publishedAt.toISOString() : null,
          createdAt: pf.createdAt.toISOString(),
          responseCount: pf.responseCount,
          latestResponseAt: pf.latestResponseAt ? pf.latestResponseAt.toISOString() : null,
          averageRating,
          ratingScale,
          ratingScales: ratingScales.length > 0 ? ratingScales : undefined,
        };
      });

      const totalPages = Math.max(1, Math.ceil(totalItems / limit));

      return {
        forms: summaries,
        pagination: {
          totalItems,
          totalPages,
          currentPage: page,
          limit,
        },
      };
    });
  }

  /**
   * 6. GET /analytics/forms/export
   * Generates a formula-safe UTF-8 BOM CSV summary of tenant forms in bounded pages.
   */
  async buildFormsAnalyticsCsv(
    companyId: string,
    query: Omit<AnalyticsFormsQueryDto, 'page' | 'limit'>,
    callbacks: {
      onHeadersReady?: (filename: string) => void;
      onChunk: (chunk: string) => void;
    }
  ): Promise<{ filename: string; rowCount: number }> {
    const parsed = analyticsFormsExportQuerySchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.errors.map((e) => e.message).join(', ')
      );
    }

    const firstPage = await this.getFormsAnalytics(companyId, {
      ...parsed.data,
      page: 1,
      limit: 100,
    });

    const filename = sanitizeExportFilename('feedback-forms-analytics');
    callbacks.onHeadersReady?.(filename);
    callbacks.onChunk(CSV_UTF8_BOM);
    callbacks.onChunk(
      formatCsvRow([
        'Form ID',
        'Title',
        'Slug',
        'Status',
        'Audience',
        'Anonymity Mode',
        'Response Count',
        'Average Rating',
        'Rating Scale Breakdown',
        'Latest Response At',
        'Published At',
        'Created At',
      ])
    );

    const emitForms = (items: FormAnalyticsSummary[]) => {
      for (const f of items) {
        const scalesSummary = (f.ratingScales || [])
          .map(
            (s) =>
              `${s.minRating}-${s.maxRating}: avg ${s.averageRating} (${s.count})`
          )
          .join(' | ');
        callbacks.onChunk(
          formatCsvRow([
            f.formId,
            f.title,
            f.slug,
            f.status,
            f.audienceType,
            f.anonymityMode,
            f.responseCount,
            f.averageRating ?? '',
            scalesSummary,
            f.latestResponseAt ?? '',
            f.publishedAt ?? '',
            f.createdAt,
          ])
        );
      }
    };

    emitForms(firstPage.forms);
    let rowCount = firstPage.forms.length;

    for (let page = 2; page <= firstPage.pagination.totalPages; page++) {
      const next = await this.getFormsAnalytics(companyId, {
        ...parsed.data,
        page,
        limit: 100,
      });
      emitForms(next.forms);
      rowCount += next.forms.length;
    }

    return { filename, rowCount };
  }
}
