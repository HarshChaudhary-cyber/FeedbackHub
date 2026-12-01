import type {
  PaginatedResponsesResponse,
  ResponseDetailResponse,
  ResponseListQuery,
} from '@feedbackhub/types';
import { buildQueryString, fetchTenantJson } from './apiBase';

export class ResponsesApiClient {
  static async listResponses(
    query: ResponseListQuery = {},
    signal?: AbortSignal
  ): Promise<PaginatedResponsesResponse> {
    const qs = buildQueryString({
      page: query.page,
      limit: query.limit,
      formId: query.formId,
      status: query.status,
      isAnonymous:
        typeof query.isAnonymous === 'boolean' ? String(query.isAnonymous) : undefined,
      search: query.search,
      startDate: query.startDate,
      endDate: query.endDate,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
    });
    return fetchTenantJson<PaginatedResponsesResponse>(`/responses${qs}`, signal);
  }

  static async getResponseDetail(
    responseId: string,
    signal?: AbortSignal
  ): Promise<ResponseDetailResponse> {
    return fetchTenantJson<ResponseDetailResponse>(
      `/responses/${encodeURIComponent(responseId)}`,
      signal
    );
  }
}
