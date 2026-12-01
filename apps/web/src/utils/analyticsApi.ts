import type {
  AnalyticsFormsQuery,
  AnalyticsFormsResponse,
  AnalyticsOverviewQuery,
  AnalyticsOverviewResponse,
  AnalyticsQuestionsQuery,
  AnalyticsQuestionsResponse,
  AnalyticsRatingsQuery,
  AnalyticsRatingsResponse,
  AnalyticsTrendsQuery,
  AnalyticsTrendsResponse,
} from '@feedbackhub/types';
import { buildQueryString, fetchTenantJson } from './apiBase';

export class AnalyticsApiClient {
  static async getOverview(
    query: AnalyticsOverviewQuery = {},
    signal?: AbortSignal
  ): Promise<AnalyticsOverviewResponse> {
    const qs = buildQueryString({
      startDate: query.startDate,
      endDate: query.endDate,
      formId: query.formId,
    });
    return fetchTenantJson<AnalyticsOverviewResponse>(
      `/analytics/overview${qs}`,
      signal
    );
  }

  static async getTrends(
    query: AnalyticsTrendsQuery = {},
    signal?: AbortSignal
  ): Promise<AnalyticsTrendsResponse> {
    const qs = buildQueryString({
      startDate: query.startDate,
      endDate: query.endDate,
      interval: query.interval,
      formId: query.formId,
    });
    return fetchTenantJson<AnalyticsTrendsResponse>(
      `/analytics/trends${qs}`,
      signal
    );
  }

  static async getRatings(
    query: AnalyticsRatingsQuery = {},
    signal?: AbortSignal
  ): Promise<AnalyticsRatingsResponse> {
    const qs = buildQueryString({
      startDate: query.startDate,
      endDate: query.endDate,
      formId: query.formId,
    });
    return fetchTenantJson<AnalyticsRatingsResponse>(
      `/analytics/ratings${qs}`,
      signal
    );
  }

  static async getQuestionAnalytics(
    query: AnalyticsQuestionsQuery,
    signal?: AbortSignal
  ): Promise<AnalyticsQuestionsResponse> {
    const qs = buildQueryString({
      formId: query.formId,
      startDate: query.startDate,
      endDate: query.endDate,
    });
    return fetchTenantJson<AnalyticsQuestionsResponse>(
      `/analytics/questions${qs}`,
      signal
    );
  }

  static async getFormsAnalytics(
    query: AnalyticsFormsQuery = {},
    signal?: AbortSignal
  ): Promise<AnalyticsFormsResponse> {
    const qs = buildQueryString({
      page: query.page,
      limit: query.limit,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      status: query.status,
      search: query.search,
      startDate: query.startDate,
      endDate: query.endDate,
    });
    return fetchTenantJson<AnalyticsFormsResponse>(
      `/analytics/forms${qs}`,
      signal
    );
  }
}
