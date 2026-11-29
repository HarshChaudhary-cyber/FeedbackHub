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
  isValidIsoCalendarDate,
} from '@feedbackhub/validation';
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
    if (snapshot && typeof snapshot === 'object') {
      const min =
        typeof snapshot.minRating === 'number' && Number.isFinite(snapshot.minRating)
          ? snapshot.minRating
          : undefined;
      const max =
        typeof snapshot.maxRating === 'number' && Number.isFinite(snapshot.maxRating)
          ? snapshot.maxRating
          : undefined;
      if (min !== undefined && max !== undefined && min < max) {
        return { verified: true, minRating: min, maxRating: max };
      }
      if (max !== undefined && min === undefined && max > 1) {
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
   * Deep question-level analysis with respondent-based percentages, historical snapshot preservation,
   * version-aware breakdowns, and effective date range transparency.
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

      // Fetch questions with active and historical options
      const questions = await tx.formQuestion.findMany({
        where: { formId: targetFormId },
        include: {
          options: {
            orderBy: { orderIndex: 'asc' },
          },
        },
        orderBy: { orderIndex: 'asc' },
      });

      // Count total distinct form responses in window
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

      // Fetch answers with historical snapshots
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
        },
      });

      // Group answers by questionId
      const answersByQuestion = new Map<string, any[]>();
      for (const ans of answers) {
        if (!answersByQuestion.has(ans.questionId)) {
          answersByQuestion.set(ans.questionId, []);
        }
        answersByQuestion.get(ans.questionId)!.push(ans);
      }

      const questionAnalyticsList: QuestionAnalyticsItem[] = [];

      for (const q of questions) {
        const qAnswers = answersByQuestion.get(q.id) || [];

        // Deduplicate duplicate answer rows for the same responseId
        const seenResponseIds = new Set<string>();
        const dedupedAnswers: any[] = [];
        for (const ans of qAnswers) {
          if (!seenResponseIds.has(ans.responseId)) {
            seenResponseIds.add(ans.responseId);
            dedupedAnswers.push(ans);
          }
        }

        // Collect distinct historical titles
        const historicalTitlesSet = new Set<string>();
        for (const ans of dedupedAnswers) {
          if (ans.questionTitle && ans.questionTitle.trim() !== '') {
            historicalTitlesSet.add(ans.questionTitle.trim());
          }
        }
        const historicalTitles = Array.from(historicalTitlesSet).filter((t) => t !== q.title);

        // Group answers by version identity (questionVersionSnapshot + historical questionType)
        const versionGroups = new Map<string, any[]>();
        for (const ans of dedupedAnswers) {
          const vKey = `${ans.questionVersionSnapshot ?? 'legacy'}_${ans.questionType || q.questionType}`;
          if (!versionGroups.has(vKey)) {
            versionGroups.set(vKey, []);
          }
          versionGroups.get(vKey)!.push(ans);
        }

        // Build version analytics breakdown
        const versions: QuestionVersionAnalytics[] = [];

        for (const [, vAnswers] of versionGroups.entries()) {
          const sample = vAnswers[0];
          const histType = (sample.questionType || q.questionType) as QuestionType;
          const histVersion = sample.questionVersionSnapshot ?? null;
          const histTitle = sample.questionTitle || q.title;
          const histRules = sample.validationRulesSnapshot || (sample.question?.validationRules ?? null);

          // Count distinct answered respondents for this version
          const vDistinctRespondents = new Set<string>();
          for (const ans of vAnswers) {
            let hasAns = false;
            if (histType === 'SHORT_TEXT' || histType === 'LONG_TEXT') {
              hasAns = Boolean(ans.textValue && ans.textValue.trim() !== '');
            } else if (['RATING', 'CSAT', 'NPS', 'LIKERT_SCALE'].includes(histType)) {
              const sc = this.resolveAnswerRatingScale(ans);
              if (sc.verified && this.isValidRatingValue(ans.numberValue, sc.minRating, sc.maxRating)) {
                hasAns = true;
              }
            } else if (histType === 'SINGLE_CHOICE') {
              hasAns = Boolean(ans.selectedOptionValue || ans.textValue);
            } else if (histType === 'MULTIPLE_CHOICE') {
              const sels = ans.selectedOptions || ans.jsonValue;
              hasAns = Boolean(
                (Array.isArray(sels) && sels.length > 0) ||
                  (ans.textValue && ans.textValue.trim() !== '')
              );
            } else if (histType === 'YES_NO') {
              hasAns =
                ans.booleanValue !== null && ans.booleanValue !== undefined
                  ? true
                  : typeof ans.textValue === 'string' &&
                    ['yes', 'no', 'true', 'false'].includes(ans.textValue.trim().toLowerCase());
            }
            if (hasAns) vDistinctRespondents.add(ans.responseId);
          }

          const vItem: QuestionVersionAnalytics = {
            version: histVersion,
            questionType: histType,
            questionTitle: histTitle,
            validationRules: histRules,
            totalAnswers: vDistinctRespondents.size,
            answeredRespondents: vDistinctRespondents.size,
          };

          if (histType === 'SHORT_TEXT' || histType === 'LONG_TEXT') {
            let totalLen = 0;
            let validCount = 0;
            for (const ans of vAnswers) {
              if (vDistinctRespondents.has(ans.responseId)) {
                const txt = ans.textValue?.trim() || '';
                totalLen += txt.length;
                validCount++;
              }
            }
            vItem.textMetrics = {
              textAnswersCount: validCount,
              averageLength:
                validCount > 0 ? Math.round((totalLen / validCount) * 10) / 10 : 0,
            };
          } else if (['RATING', 'CSAT', 'NPS', 'LIKERT_SCALE'].includes(histType)) {
            let minR = 1;
            let maxR = 5;
            const distMap = new Map<number, number>();
            const vScaleBreakdownsMap = new Map<
              string,
              { minRating: number; maxRating: number; count: number; sum: number; distMap: Map<number, number> }
            >();

            for (const ans of vAnswers) {
              const sc = this.resolveAnswerRatingScale(ans);
              if (sc.verified && this.isValidRatingValue(ans.numberValue, sc.minRating, sc.maxRating)) {
                minR = sc.minRating;
                maxR = sc.maxRating;
                const scKey = `${minR}-${maxR}`;
                if (!vScaleBreakdownsMap.has(scKey)) {
                  const dm = new Map<number, number>();
                  for (let r = minR; r <= maxR; r++) dm.set(r, 0);
                  vScaleBreakdownsMap.set(scKey, { minRating: minR, maxRating: maxR, count: 0, sum: 0, distMap: dm });
                }
                const bEntry = vScaleBreakdownsMap.get(scKey)!;
                bEntry.count++;
                bEntry.sum += ans.numberValue!;
                const score = Math.round(ans.numberValue!);
                bEntry.distMap.set(score, (bEntry.distMap.get(score) || 0) + 1);

                distMap.set(score, (distMap.get(score) || 0) + 1);
              }
            }

            const vRatingScalesList: RatingScaleBreakdown[] = Array.from(vScaleBreakdownsMap.values()).map((s) => {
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
              const rules = histRules as any;
              const qMin = typeof rules?.minRating === 'number' ? rules.minRating : (histType === 'NPS' ? 0 : 1);
              const qMax = typeof rules?.maxRating === 'number' ? rules.maxRating : (histType === 'NPS' ? 10 : 5);
              const distribution: RatingScoreDistribution[] = [];
              for (let r = qMin; r <= qMax; r++) {
                distribution.push({ rating: r, count: 0, percentage: 0 });
              }
              vItem.ratingMetrics = {
                averageRating: 0,
                scale: { minRating: qMin, maxRating: qMax },
                distribution,
              };
            }
          } else if (histType === 'SINGLE_CHOICE') {
            const vOptionsMap = new Map<
              string,
              {
                label: string;
                value: string;
                count: number;
                historicalLabels: Set<string>;
              }
            >();

            if (q.options && Array.isArray(q.options)) {
              for (const opt of q.options) {
                vOptionsMap.set(opt.value, {
                  label: opt.label,
                  value: opt.value,
                  count: 0,
                  historicalLabels: new Set(),
                });
              }
            }

            for (const ans of vAnswers) {
              if (!vDistinctRespondents.has(ans.responseId)) continue;
              const optVal = ans.selectedOptionValue || ans.textValue;
              const currentOpt = q.options?.find((o: any) => o.value === optVal);
              const optLabel = currentOpt?.label || ans.selectedOptionLabel || optVal;

              if (optVal) {
                if (!vOptionsMap.has(optVal)) {
                  vOptionsMap.set(optVal, {
                    label: optLabel || optVal,
                    value: optVal,
                    count: 0,
                    historicalLabels: new Set(),
                  });
                }
                const entry = vOptionsMap.get(optVal)!;
                entry.count++;
                if (ans.selectedOptionLabel && ans.selectedOptionLabel !== entry.label) {
                  entry.historicalLabels.add(ans.selectedOptionLabel);
                }
              }
            }

            const options: ChoiceOptionAnalytics[] = Array.from(vOptionsMap.values()).map((opt) => ({
              label: opt.label,
              value: opt.value,
              count: opt.count,
              percentage:
                vDistinctRespondents.size > 0
                  ? Math.round((opt.count / vDistinctRespondents.size) * 10000) / 100
                  : 0,
              historicalLabels:
                opt.historicalLabels.size > 0 ? Array.from(opt.historicalLabels) : undefined,
            }));

            vItem.choiceMetrics = { options };
          } else if (histType === 'MULTIPLE_CHOICE') {
            const vOptionsMap = new Map<
              string,
              {
                label: string;
                value: string;
                count: number;
                historicalLabels: Set<string>;
              }
            >();

            if (q.options && Array.isArray(q.options)) {
              for (const opt of q.options) {
                vOptionsMap.set(opt.value, {
                  label: opt.label,
                  value: opt.value,
                  count: 0,
                  historicalLabels: new Set(),
                });
              }
            }

            for (const ans of vAnswers) {
              if (!vDistinctRespondents.has(ans.responseId)) continue;

              let selections: Array<{ label?: string; value: string }> = [];
              if (ans.selectedOptions && Array.isArray(ans.selectedOptions)) {
                selections = ans.selectedOptions;
              } else if (ans.jsonValue && Array.isArray(ans.jsonValue)) {
                selections = ans.jsonValue.map((it: any) =>
                  typeof it === 'string' ? { label: it, value: it } : it
                );
              } else if (ans.textValue) {
                selections = ans.textValue.split(',').map((s: string) => ({
                  label: s.trim(),
                  value: s.trim(),
                }));
              }

              const selectedValuesInThisResponse = new Set<string>();

              for (const sel of selections) {
                if (sel && sel.value && !selectedValuesInThisResponse.has(sel.value)) {
                  selectedValuesInThisResponse.add(sel.value);
                  const currentOpt = q.options?.find((o: any) => o.value === sel.value);
                  const optLabel = currentOpt?.label || sel.label || sel.value;

                  if (!vOptionsMap.has(sel.value)) {
                    vOptionsMap.set(sel.value, {
                      label: optLabel || sel.value,
                      value: sel.value,
                      count: 0,
                      historicalLabels: new Set(),
                    });
                  }
                  const entry = vOptionsMap.get(sel.value)!;
                  entry.count++;
                  if (sel.label && sel.label !== entry.label) {
                    entry.historicalLabels.add(sel.label);
                  }
                }
              }
            }

            const options: ChoiceOptionAnalytics[] = Array.from(vOptionsMap.values()).map((opt) => ({
              label: opt.label,
              value: opt.value,
              count: opt.count,
              percentage:
                vDistinctRespondents.size > 0
                  ? Math.round((opt.count / vDistinctRespondents.size) * 10000) / 100
                  : 0,
              historicalLabels:
                opt.historicalLabels.size > 0 ? Array.from(opt.historicalLabels) : undefined,
            }));

            vItem.choiceMetrics = { options };
          } else if (histType === 'YES_NO') {
            let yesCount = 0;
            let noCount = 0;

            for (const ans of vAnswers) {
              if (!vDistinctRespondents.has(ans.responseId)) continue;

              if (ans.booleanValue === true) {
                yesCount++;
              } else if (ans.booleanValue === false) {
                noCount++;
              } else if (ans.textValue) {
                const val = ans.textValue.trim().toLowerCase();
                if (val === 'yes' || val === 'true') {
                  yesCount++;
                } else if (val === 'no' || val === 'false') {
                  noCount++;
                }
              }
            }

            const answeredYesNo = yesCount + noCount;
            vItem.yesNoMetrics = {
              yesCount,
              noCount,
              yesPercentage:
                answeredYesNo > 0 ? Math.round((yesCount / answeredYesNo) * 10000) / 100 : 0,
              noPercentage:
                answeredYesNo > 0 ? Math.round((noCount / answeredYesNo) * 10000) / 100 : 0,
            };
          }

          versions.push(vItem);
        }

        // Determine distinct answered respondents for the CURRENT question type only
        const currentTypeAnswers = dedupedAnswers.filter(
          (ans) => (ans.questionType || q.questionType) === q.questionType
        );

        const currentDistinctRespondents = new Set<string>();
        for (const ans of currentTypeAnswers) {
          let hasAnswer = false;
          if (q.questionType === 'SHORT_TEXT' || q.questionType === 'LONG_TEXT') {
            hasAnswer = Boolean(ans.textValue && ans.textValue.trim() !== '');
          } else if (['RATING', 'CSAT', 'NPS', 'LIKERT_SCALE'].includes(q.questionType)) {
            const sc = this.resolveAnswerRatingScale(ans);
            if (sc.verified && this.isValidRatingValue(ans.numberValue, sc.minRating, sc.maxRating)) {
              hasAnswer = true;
            }
          } else if (q.questionType === 'SINGLE_CHOICE') {
            hasAnswer = Boolean(ans.selectedOptionValue || ans.textValue);
          } else if (q.questionType === 'MULTIPLE_CHOICE') {
            const sels = ans.selectedOptions || ans.jsonValue;
            hasAnswer = Boolean(
              (Array.isArray(sels) && sels.length > 0) ||
                (ans.textValue && ans.textValue.trim() !== '')
            );
          } else if (q.questionType === 'YES_NO') {
            hasAnswer =
              ans.booleanValue !== null && ans.booleanValue !== undefined
                ? true
                : typeof ans.textValue === 'string' &&
                  ['yes', 'no', 'true', 'false'].includes(ans.textValue.trim().toLowerCase());
          }
          if (hasAnswer) {
            currentDistinctRespondents.add(ans.responseId);
          }
        }

        const totalAnswers = currentDistinctRespondents.size;
        const responseRate =
          totalResponses > 0 ? Math.round((totalAnswers / totalResponses) * 10000) / 100 : 0;

        const item: QuestionAnalyticsItem = {
          questionId: q.id,
          questionTitle: q.title,
          historicalTitles: historicalTitles.length > 0 ? historicalTitles : undefined,
          questionType: q.questionType as any,
          isRequired: q.isRequired,
          orderIndex: q.orderIndex,
          totalAnswers,
          responseRate,
          versions: versions.length > 0 ? versions : undefined,
        };

        // Populate primary metrics matching current question type
        switch (q.questionType) {
          case 'SHORT_TEXT':
          case 'LONG_TEXT': {
            let totalLength = 0;
            let validTextCount = 0;
            for (const ans of currentTypeAnswers) {
              if (currentDistinctRespondents.has(ans.responseId)) {
                const txt = ans.textValue?.trim() || '';
                totalLength += txt.length;
                validTextCount++;
              }
            }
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
            const rules = q.validationRules as any;
            const qMin = typeof rules?.minRating === 'number' ? rules.minRating : (q.questionType === 'NPS' ? 0 : 1);
            const qMax = typeof rules?.maxRating === 'number' ? rules.maxRating : (q.questionType === 'NPS' ? 10 : 5);

            const currentScaleMap = new Map<
              string,
              { minRating: number; maxRating: number; count: number; sum: number; distMap: Map<number, number> }
            >();

            for (const ans of currentTypeAnswers) {
              const sc = this.resolveAnswerRatingScale(ans);
              if (sc.verified && this.isValidRatingValue(ans.numberValue, sc.minRating, sc.maxRating)) {
                const scKey = `${sc.minRating}-${sc.maxRating}`;
                if (!currentScaleMap.has(scKey)) {
                  const dm = new Map<number, number>();
                  for (let r = sc.minRating; r <= sc.maxRating; r++) dm.set(r, 0);
                  currentScaleMap.set(scKey, {
                    minRating: sc.minRating,
                    maxRating: sc.maxRating,
                    count: 0,
                    sum: 0,
                    distMap: dm,
                  });
                }
                const bEntry = currentScaleMap.get(scKey)!;
                bEntry.count++;
                bEntry.sum += ans.numberValue!;
                const score = Math.round(ans.numberValue!);
                bEntry.distMap.set(score, (bEntry.distMap.get(score) || 0) + 1);
              }
            }

            const ratingScalesList: RatingScaleBreakdown[] = Array.from(
              currentScaleMap.values()
            ).map((s) => {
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
              const distribution: RatingScoreDistribution[] = [];
              for (let r = qMin; r <= qMax; r++) {
                distribution.push({ rating: r, count: 0, percentage: 0 });
              }
              item.ratingMetrics = {
                averageRating: 0,
                scale: { minRating: qMin, maxRating: qMax },
                distribution,
              };
            }
            break;
          }

          case 'SINGLE_CHOICE': {
            const optionsMap = new Map<
              string,
              {
                label: string;
                value: string;
                count: number;
                historicalLabels: Set<string>;
              }
            >();

            if (q.options && Array.isArray(q.options)) {
              for (const opt of q.options) {
                optionsMap.set(opt.value, {
                  label: opt.label,
                  value: opt.value,
                  count: 0,
                  historicalLabels: new Set(),
                });
              }
            }

            for (const ans of currentTypeAnswers) {
              if (!currentDistinctRespondents.has(ans.responseId)) continue;
              const optVal = ans.selectedOptionValue || ans.textValue;
              const optLabel = ans.selectedOptionLabel || optVal;

              if (optVal) {
                if (!optionsMap.has(optVal)) {
                  optionsMap.set(optVal, {
                    label: optLabel || optVal,
                    value: optVal,
                    count: 0,
                    historicalLabels: new Set(),
                  });
                }
                const entry = optionsMap.get(optVal)!;
                entry.count++;
                if (ans.selectedOptionLabel && ans.selectedOptionLabel !== entry.label) {
                  entry.historicalLabels.add(ans.selectedOptionLabel);
                }
              }
            }

            const options: ChoiceOptionAnalytics[] = Array.from(optionsMap.values()).map((opt) => ({
              label: opt.label,
              value: opt.value,
              count: opt.count,
              percentage:
                totalAnswers > 0 ? Math.round((opt.count / totalAnswers) * 10000) / 100 : 0,
              historicalLabels:
                opt.historicalLabels.size > 0 ? Array.from(opt.historicalLabels) : undefined,
            }));

            item.choiceMetrics = { options };
            break;
          }

          case 'MULTIPLE_CHOICE': {
            const optionsMap = new Map<
              string,
              {
                label: string;
                value: string;
                count: number;
                historicalLabels: Set<string>;
              }
            >();

            if (q.options && Array.isArray(q.options)) {
              for (const opt of q.options) {
                optionsMap.set(opt.value, {
                  label: opt.label,
                  value: opt.value,
                  count: 0,
                  historicalLabels: new Set(),
                });
              }
            }

            for (const ans of currentTypeAnswers) {
              if (!currentDistinctRespondents.has(ans.responseId)) continue;

              let selections: Array<{ label?: string; value: string }> = [];
              if (ans.selectedOptions && Array.isArray(ans.selectedOptions)) {
                selections = ans.selectedOptions;
              } else if (ans.jsonValue && Array.isArray(ans.jsonValue)) {
                selections = ans.jsonValue.map((it: any) =>
                  typeof it === 'string' ? { label: it, value: it } : it
                );
              } else if (ans.textValue) {
                selections = ans.textValue.split(',').map((s: string) => ({
                  label: s.trim(),
                  value: s.trim(),
                }));
              }

              const selectedValuesInThisResponse = new Set<string>();

              for (const sel of selections) {
                if (sel && sel.value && !selectedValuesInThisResponse.has(sel.value)) {
                  selectedValuesInThisResponse.add(sel.value);

                  if (!optionsMap.has(sel.value)) {
                    optionsMap.set(sel.value, {
                      label: sel.label || sel.value,
                      value: sel.value,
                      count: 0,
                      historicalLabels: new Set(),
                    });
                  }
                  const entry = optionsMap.get(sel.value)!;
                  entry.count++;
                  if (sel.label && sel.label !== entry.label) {
                    entry.historicalLabels.add(sel.label);
                  }
                }
              }
            }

            const options: ChoiceOptionAnalytics[] = Array.from(optionsMap.values()).map((opt) => ({
              label: opt.label,
              value: opt.value,
              count: opt.count,
              percentage:
                totalAnswers > 0 ? Math.round((opt.count / totalAnswers) * 10000) / 100 : 0,
              historicalLabels:
                opt.historicalLabels.size > 0 ? Array.from(opt.historicalLabels) : undefined,
            }));

            item.choiceMetrics = { options };
            break;
          }

          case 'YES_NO': {
            let yesCount = 0;
            let noCount = 0;

            for (const ans of currentTypeAnswers) {
              if (!currentDistinctRespondents.has(ans.responseId)) continue;

              if (ans.booleanValue === true) {
                yesCount++;
              } else if (ans.booleanValue === false) {
                noCount++;
              } else if (ans.textValue) {
                const val = ans.textValue.trim().toLowerCase();
                if (val === 'yes' || val === 'true') {
                  yesCount++;
                } else if (val === 'no' || val === 'false') {
                  noCount++;
                }
              }
            }

            const answeredYesNo = yesCount + noCount;
            item.yesNoMetrics = {
              yesCount,
              noCount,
              yesPercentage:
                answeredYesNo > 0 ? Math.round((yesCount / answeredYesNo) * 10000) / 100 : 0,
              noPercentage:
                answeredYesNo > 0 ? Math.round((noCount / answeredYesNo) * 10000) / 100 : 0,
            };
            break;
          }
        }

        questionAnalyticsList.push(item);
      }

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
}
