import type {
  AnonymityMode,
  ChoiceOptionSnapshot,
  FeedbackAudience,
  QuestionType,
  QuestionValidationRules,
  ResponseStatus,
} from './feedback';
import type { DateRangeFilter, PaginationMeta, SortOrder } from './analytics';

export type ResponseListSortBy = 'submittedAt' | 'status';

export interface ResponseListQuery extends DateRangeFilter {
  page?: number;
  limit?: number;
  formId?: string;
  status?: ResponseStatus;
  isAnonymous?: boolean;
  search?: string;
  sortBy?: ResponseListSortBy;
  sortOrder?: SortOrder;
}

export interface ResponsePrimaryRatingPreview {
  value: number;
  minRating: number;
  maxRating: number;
}

export interface ResponseSummaryItem {
  id: string;
  formId: string;
  formTitle: string;
  formSlug: string;
  submissionToken: string;
  isAnonymous: boolean;
  respondentName: string | null;
  respondentEmail: string | null;
  status: ResponseStatus;
  submittedAt: string;
  answerCount: number;
  primaryPreview: string | null;
  primaryRating: ResponsePrimaryRatingPreview | null;
}

export interface PaginatedResponsesResponse {
  responses: ResponseSummaryItem[];
  pagination: PaginationMeta;
}

export interface ResponseDetailAnswer {
  id: string;
  questionId: string;
  questionTitle: string;
  questionType: QuestionType | string;
  questionVersion: number | null;
  orderIndex: number;
  validationRules?: QuestionValidationRules | null;
  selectedOptionLabel?: string | null;
  selectedOptionValue?: string | null;
  selectedOptions?: ChoiceOptionSnapshot[] | null;
  textValue?: string | null;
  numberValue?: number | null;
  booleanValue?: boolean | null;
  jsonValue?: unknown;
  displayValue: string;
}

export interface ResponseDetailResponse {
  id: string;
  formId: string;
  formTitle: string;
  formSlug: string;
  audienceType: FeedbackAudience;
  anonymityMode: AnonymityMode;
  submissionToken: string;
  isAnonymous: boolean;
  respondentName: string | null;
  respondentEmail: string | null;
  status: ResponseStatus;
  submittedAt: string;
  createdAt: string;
  answers: ResponseDetailAnswer[];
}

export interface ResponseExportQuery extends DateRangeFilter {
  formId?: string;
  status?: ResponseStatus;
  isAnonymous?: boolean;
  search?: string;
  sortBy?: ResponseListSortBy;
  sortOrder?: SortOrder;
}
