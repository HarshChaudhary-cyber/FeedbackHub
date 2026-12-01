# FeedbackHub REST API Documentation

This document describes the tenant-aware REST APIs powering the FeedbackHub platform.

---

## 1. General Principles

### Base URL & Versioning
All backend API routes are prefixed under:
```
/api/v1
```

### Authentication & Tenant Resolution
- **Authentication**: Stateful session cookie `feedhub_session` validated against `AuthSession` in PostgreSQL.
- **Tenant Context**: Resolved via `TenantResolutionGuard` and verified via `TenantMembershipGuard`. The caller's tenant (`companyId`) is resolved strictly server-side from subdomain, `x-company-slug` header, or the authenticated user's active company membership.
- **Role Enforcement**: Protected administrative and analytics endpoints enforce RBAC via `TenantRoleGuard` and `@RequireRoles('OWNER', 'ADMIN', 'MANAGER')`.
- **Transaction-Scoped PostgreSQL RLS**: Every tenant-protected database query executes inside `withTenantContext(companyId, undefined, async (tx) => { ... })`. This atomically sets PostgreSQL session configuration `app.current_tenant_id` for the duration of the transaction, ensuring full compliance with PostgreSQL Row-Level Security policies. Client-supplied query parameters are never trusted to override tenant ownership.

---

## 2. Analytics & Data Aggregation Endpoints (Phase 7.1)

Analytics endpoints are registered under both `/api/v1/analytics/*` and `/api/v1/tenant/analytics/*` for backwards-compatible routing conventions.

### Summary of Endpoints
| Method | Path | Required Role | Description |
|---|---|---|---|
| `GET` | `/analytics/overview` | `OWNER`, `ADMIN`, `MANAGER` | High-level summary metrics, scale-isolated ratings, and prior period comparison |
| `GET` | `/analytics/trends` | `OWNER`, `ADMIN`, `MANAGER` | Time-series feedback submission volume and scale-aware rating trends |
| `GET` | `/analytics/ratings` | `OWNER`, `ADMIN`, `MANAGER` | Scale-aware rating aggregations, distributions, and question breakdowns |
| `GET` | `/analytics/questions` | `OWNER`, `ADMIN`, `MANAGER` | Deep question-level analytics for a specific form with historical snapshots |
| `GET` | `/analytics/forms` | `OWNER`, `ADMIN`, `MANAGER` | Paginated forms directory with database-level pagination and performance metrics |

---

### 2.1 GET /analytics/overview

Retrieves high-level performance metrics for the authenticated company, including total submission volume, date-filtered submission volume, published forms count, scale-aware average rating, and a comparative prior-period analysis.

#### Date Range & Window Semantics
- When both `startDate` and `endDate` are supplied, the exact window `[startDate, endDate]` is used.
- When only `startDate` is supplied, the window spans from `startDate` through the current time.
- When only `endDate` is supplied, a default 30-day window ending on `endDate` is used.
- When neither date is supplied, a default 30-day window ending now is used.
- Calendar dates are strictly validated: nonexistent calendar dates (e.g. `2023-02-29`, `2026-04-31`, `2026-13-01`) are rejected with `400 Bad Request`.
- End dates in `YYYY-MM-DD` format are inclusive through `23:59:59.999Z` in UTC.
- The `previousPeriod` is calculated with the **exact same effective duration** as the current period immediately preceding `startDate`.

#### Rating Scale Isolation Rules
- Ratings with incompatible scales (e.g. 1–5 stars and 0–10 NPS) are **never averaged together**.
- If exactly one rating scale is present among answers in the window, `averageRating` and `ratingScale` (`{ minRating, maxRating }`) are returned.
- If multiple incompatible scales exist, `averageRating` is `null` and `ratingScales` returns an array of per-scale breakdowns.
- `ratingResponsesCount` counts all valid ratings answered. Out-of-range, non-finite, or non-step numbers are discarded.

#### Query Parameters
- `startDate` *(optional, string)*: ISO-8601 start date (e.g. `2026-01-01`).
- `endDate` *(optional, string)*: ISO-8601 end date (e.g. `2026-01-31`).
- `formId` *(optional, UUID)*: Filter overview metrics strictly to a single form owned by the tenant.

#### Example Response (Single Scale)
```json
{
  "totalResponses": 1420,
  "filteredResponses": 250,
  "publishedFormsCount": 4,
  "averageRating": 4.65,
  "ratingResponsesCount": 210,
  "ratingScale": { "minRating": 1, "maxRating": 5 },
  "previousPeriod": {
    "startDate": "2025-12-01T00:00:00.000Z",
    "endDate": "2025-12-31T23:59:59.999Z",
    "responseCount": 200,
    "averageRating": 4.40,
    "responseChangePercentage": 25.0,
    "ratingChange": 0.25
  }
}
```

#### Example Response (Multiple Incompatible Scales)
```json
{
  "totalResponses": 1420,
  "filteredResponses": 250,
  "publishedFormsCount": 4,
  "averageRating": null,
  "ratingResponsesCount": 210,
  "ratingScale": null,
  "ratingScales": [
    {
      "minRating": 1,
      "maxRating": 5,
      "averageRating": 4.65,
      "count": 160,
      "distribution": [...]
    },
    {
      "minRating": 0,
      "maxRating": 10,
      "averageRating": 8.5,
      "count": 50,
      "distribution": [...]
    }
  ],
  "previousPeriod": {
    "startDate": "2025-12-01T00:00:00.000Z",
    "endDate": "2025-12-31T23:59:59.999Z",
    "responseCount": 200,
    "averageRating": null,
    "responseChangePercentage": 25.0,
    "ratingChange": null
  }
}
```

---

### 2.2 GET /analytics/trends

Returns continuous time-series buckets of feedback submission volume and average rating over the requested date range. Buckets are **guaranteed to be zero-filled**, ensuring graphs render continuous lines without gaps.

#### Monthly Bucket Rollover Safety & Scale-Specific Series
- Monthly intervals anchor cursors to day 1 UTC of each month before incrementing, preventing month skips when date ranges begin near month ends (e.g. January 31, March 30, leap years).
- **Scale-Specific Time Series**: Buckets provide discrete `ratingScales` breakdowns for each scale observed across the period, allowing the frontend to plot independent series per scale without gaps.
- **Period-Wide Legacy Rating Average**: The legacy `averageRating` on individual buckets is populated only when the entire query period has one unambiguous rating scale. If multiple scales exist across the requested period, `averageRating` is `null` across all buckets to prevent invalid combined time series.

#### Query Parameters
- `startDate` *(optional, string)*: ISO-8601 start date.
- `endDate` *(optional, string)*: ISO-8601 end date.
- `interval` *(optional, enum)*: `'day'` (default, max 366 days), `'week'` (max 104 weeks), or `'month'` (max 60 months).
- `formId` *(optional, UUID)*: Filter trend metrics to a specific form.

#### Example Response
```json
{
  "interval": "day",
  "startDate": "2026-01-01T00:00:00.000Z",
  "endDate": "2026-01-05T23:59:59.999Z",
  "formId": null,
  "totalResponses": 15,
  "buckets": [
    { "date": "2026-01-01", "count": 4, "averageRating": 4.5 },
    { "date": "2026-01-02", "count": 0, "averageRating": null },
    { "date": "2026-01-03", "count": 6, "averageRating": 4.8 },
    { "date": "2026-01-04", "count": 2, "averageRating": 3.5 },
    { "date": "2026-01-05", "count": 3, "averageRating": 5.0 }
  ]
}
```

---

### 2.3 GET /analytics/ratings

Provides scale-aware rating aggregations. Because surveys may contain questions configured with different scales (e.g., 1–5 stars vs. 0–10 NPS), **ratings with incompatible scales are never averaged together**. The API groups ratings into isolated scale definitions and provides individual score distributions.

#### Multi-Scale Rules
- `overallAverage` is `null` if multiple scales exist across the dataset or if no ratings exist.
- `distribution` is empty `[]` if multiple scales exist or if no ratings exist. A default 1–5 distribution is never fabricated.
- Individual distributions are always available in the `scales` array.

#### Query Parameters
- `startDate` *(optional, string)*: ISO-8601 start date.
- `endDate` *(optional, string)*: ISO-8601 end date.
- `formId` *(optional, UUID)*: Filter ratings to a specific form.

#### Example Response
```json
{
  "overallAverage": null,
  "totalRatings": 350,
  "scales": [
    {
      "minRating": 1,
      "maxRating": 5,
      "averageRating": 4.65,
      "count": 300,
      "distribution": [
        { "rating": 1, "count": 5, "percentage": 1.67 },
        { "rating": 2, "count": 10, "percentage": 3.33 },
        { "rating": 3, "count": 25, "percentage": 8.33 },
        { "rating": 4, "count": 60, "percentage": 20.0 },
        { "rating": 5, "count": 200, "percentage": 66.67 }
      ]
    },
    {
      "minRating": 0,
      "maxRating": 10,
      "averageRating": 8.8,
      "count": 50,
      "distribution": [
        { "rating": 0, "count": 0, "percentage": 0.0 },
        { "rating": 10, "count": 25, "percentage": 50.0 }
      ]
    }
  ],
  "byQuestion": [
    {
      "questionId": "e0000002-1111-2222-3333-444455556666",
      "questionTitle": "Overall product satisfaction",
      "formId": "a0000001-1111-2222-3333-444455556666",
      "formTitle": "Customer Satisfaction Survey",
      "scale": { "minRating": 1, "maxRating": 5 },
      "averageRating": 4.65,
      "count": 300,
      "distribution": [
        { "rating": 5, "count": 200, "percentage": 66.67 }
      ]
    }
  ],
  "distribution": []
}
```

---

### 2.4 GET /analytics/questions

Provides deep, type-specific analytical metrics across all question types supported by FeedbackHub (`SHORT_TEXT`, `LONG_TEXT`, `RATING`, `CSAT`, `NPS`, `LIKERT_SCALE`, `SINGLE_CHOICE`, `MULTIPLE_CHOICE`, `YES_NO`). All answer aggregations are computed directly in PostgreSQL without loading raw answer rows into application memory.

#### Historical Snapshots, Question Versioning & Metric Isolation
1. **PostgreSQL Database-Side Aggregation**: Inside `withTenantContext(companyId)`, `FeedbackAnswer` records are deduplicated deterministically per `(questionId, responseId)` via `DISTINCT ON (a."questionId", a."responseId") ... ORDER BY a."createdAt" ASC, a."id" ASC` and grouped in PostgreSQL by `(questionId, questionVersionSnapshot, questionType)`, verified rating scale, and choice options.
2. **Historical Version Integrity**: Answers are evaluated against snapshots recorded at submission time (`questionType`, `questionVersionSnapshot`, `validationRulesSnapshot`, `selectedOptionLabel`, `selectedOptionValue`, `selectedOptions`), never by reinterpreting old answers through current mutable question definitions. Incompatible evolutions (e.g. `SHORT_TEXT` changed to `RATING`, `SINGLE_CHOICE` changed to `MULTIPLE_CHOICE`, or a 1-5 scale changed to 0-10) expose distinct historical `versions` entries (`QuestionVersionAnalytics`) so historical data remains uncorrupted.
3. **Current Question Version & Type Metric Isolation**: Top-level metrics on `QuestionAnalyticsItem` (`ratingMetrics`, `choiceMetrics`, `yesNoMetrics`, `textMetrics`, `totalAnswers`) are strictly scoped to answers whose snapshot matches **both** the question's current `questionType` and current `version` (excluding legacy/null or older versions of the same or different types). Historical versions—including same-type configuration updates such as a `RATING` question evolving from 1–5 in version 1 to 0–10 in version 2—remain independently accessible under `versions`.
4. **Comprehensive Version Metrics**: Each entry in `QuestionVersionAnalytics` provides type-appropriate analytics:
   - `choiceMetrics`: Choice distributions and respondent-based percentages for `SINGLE_CHOICE` and `MULTIPLE_CHOICE` versions.
   - `yesNoMetrics`: `yesCount`, `noCount`, `yesPercentage`, and `noPercentage` for `YES_NO` versions.
   - `textMetrics`: `textAnswersCount` and `averageLength` for text versions.
   - `ratingMetrics` & `ratingScales`: Scale bounds, average rating, and score distributions for rating versions.
5. **Option Renaming, Deleted Options & Malformed JSONB Safety**: Choice analytics track historical label changes via `historicalLabels` and retain deleted option values with their historical counts. Multiple-choice JSONB arrays (`selectedOptions` / `jsonValue`) and rating `validationRulesSnapshot` bounds are guarded in PostgreSQL with staged nested `CASE` expressions checking `jsonb_typeof(...)` before calling `jsonb_array_length()`, `jsonb_array_elements()`, or numeric casts, protecting against malformed non-array, string, or null JSON values.
6. **Respondent Denominator**: Percentages are calculated based on **distinct respondents who actually answered the question**, not raw answer rows. Duplicate answer rows from the same response and duplicate selections within a respondent's answer are deduplicated per respondent.
7. **Multiple-Choice Percentages**: Calculated as `distinctRespondentsWhoSelectedOption / answeredRespondents * 100`. The sum across options can legitimately exceed 100%.
8. **Legacy / Unverified Answers**: Answers submitted before snapshot capabilities were introduced without reliable scale records (where `validationRulesSnapshot` is `null` or malformed) are classified as unverified and excluded from verified scale averages.
9. **Date-Range Protection (365-Day Maximum) & Effective Window Transparency**:
   - The effective date range (`effectiveEnd - effectiveStart`) is capped at **365 days**.
   - Supplying both dates exceeding 365 days, or supplying only `startDate` older than 365 days from the current time, is rejected with `400 Bad Request`.
   - Supplying only `endDate` uses a 30-day window ending on `endDate`; omitting both dates uses a default 30-day window ending now.
   - Both `startDate` and `endDate` are returned as validated ISO strings reflecting the exact effective filter applied to the database.
10. **Privacy Protection**: Open-ended text metrics provide `textAnswersCount` and `averageLength` without leaking raw respondent text or PII.

#### Query Parameters
- `formId` *(REQUIRED, UUID)*: The unique identifier of the form. Returns `404 Not Found` if form does not belong to tenant.
- `startDate` *(optional, string)*: ISO-8601 start date (maximum effective window: **365 days**).
- `endDate` *(optional, string)*: ISO-8601 end date (maximum effective window: **365 days**).

#### Example Response
```json
{
  "formId": "a0000001-1111-2222-3333-444455556666",
  "formTitle": "Customer Satisfaction Survey",
  "totalResponses": 100,
  "startDate": "2026-01-01T00:00:00.000Z",
  "endDate": "2026-01-31T23:59:59.999Z",
  "questions": [
    {
      "questionId": "e0000001-1111-2222-3333-444455556666",
      "questionTitle": "What did you like most?",
      "questionType": "SHORT_TEXT",
      "isRequired": true,
      "orderIndex": 0,
      "totalAnswers": 92,
      "responseRate": 92.0,
      "textMetrics": {
        "textAnswersCount": 92,
        "averageLength": 45.8
      }
    },
    {
      "questionId": "e0000002-1111-2222-3333-444455556666",
      "questionTitle": "Overall satisfaction",
      "historicalTitles": ["Legacy Question Title V1"],
      "questionType": "RATING",
      "isRequired": true,
      "orderIndex": 1,
      "totalAnswers": 98,
      "responseRate": 98.0,
      "ratingMetrics": {
        "averageRating": 4.7,
        "scale": { "minRating": 1, "maxRating": 5 },
        "distribution": [
          { "rating": 5, "count": 75, "percentage": 76.53 }
        ]
      }
    },
    {
      "questionId": "e0000003-1111-2222-3333-444455556666",
      "questionTitle": "Favorite theme color",
      "questionType": "SINGLE_CHOICE",
      "isRequired": false,
      "orderIndex": 2,
      "totalAnswers": 80,
      "responseRate": 80.0,
      "choiceMetrics": {
        "options": [
          {
            "label": "Purple",
            "value": "purple",
            "count": 50,
            "percentage": 62.5,
            "historicalLabels": ["Deep Purple"]
          },
          { "label": "Blue", "value": "blue", "count": 30, "percentage": 37.5 },
          { "label": "Green", "value": "green", "count": 0, "percentage": 0.0 }
        ]
      }
    },
    {
      "questionId": "e0000004-1111-2222-3333-444455556666",
      "questionTitle": "Which features do you use?",
      "questionType": "MULTIPLE_CHOICE",
      "isRequired": false,
      "orderIndex": 3,
      "totalAnswers": 80,
      "responseRate": 80.0,
      "choiceMetrics": {
        "options": [
          { "label": "Feature A", "value": "feat_a", "count": 60, "percentage": 75.0 },
          { "label": "Feature B", "value": "feat_b", "count": 40, "percentage": 50.0 },
          { "label": "Removed Feature X", "value": "feat_x", "count": 20, "percentage": 25.0 }
        ]
      }
    },
    {
      "questionId": "e0000005-1111-2222-3333-444455556666",
      "questionTitle": "Would you recommend us to a friend?",
      "questionType": "YES_NO",
      "isRequired": true,
      "orderIndex": 4,
      "totalAnswers": 95,
      "responseRate": 95.0,
      "yesNoMetrics": {
        "yesCount": 90,
        "noCount": 5,
        "yesPercentage": 94.74,
        "noPercentage": 5.26
      }
    }
  ]
}
```

---

### 2.5 GET /analytics/forms

Lists company forms accompanied by response counts, latest response timestamp, and average ratings with database-level pagination and deterministic sorting.

#### Database-Level Pagination, Case-Insensitive Search & Scale Rules
- Database-level pagination (`LIMIT`, `OFFSET`) and ordering apply across **all supported sort fields**, including native columns (`createdAt`, `publishedAt`, `title`) and computed aggregation metrics (`responseCount`, `latestResponseAt`).
- A secondary sort tie-breaker (`id: asc`) guarantees deterministic order across pages.
- **Case-Insensitive Search & Count Consistency**: The `search` filter is evaluated using SQL `ILIKE` and Prisma `mode: 'insensitive'` across `title` and `internalName`. The total count in pagination metadata (`totalItems`) strictly matches the filtered results, ensuring consistency when searching with varying casing.
- Detailed scale-aware rating summaries are computed **only for the forms on the active page**, avoiding unbounded response and answer memory loading.
- Forms with questions on multiple different scales return `averageRating: null` and `ratingScale: null`, with discrete breakdowns in `ratingScales`.

#### Query Parameters
- `page` *(optional, integer)*: 1-based page number (default: `1`).
- `limit` *(optional, integer)*: Items per page (default: `10`, max: `100`).
- `sortBy` *(optional, enum)*: `'title'`, `'responseCount'`, `'latestResponseAt'`, `'createdAt'`, `'publishedAt'` (default: `'createdAt'`).
- `sortOrder` *(optional, enum)*: `'asc'` or `'desc'` (default: `'desc'`).
- `status` *(optional, enum)*: Filter by `'DRAFT'`, `'PUBLISHED'`, or `'ARCHIVED'`.
- `search` *(optional, string)*: Case-insensitive search keyword matching form title or internal name.
- `startDate` *(optional, string)*: ISO-8601 start date for metric aggregation.
- `endDate` *(optional, string)*: ISO-8601 end date for metric aggregation.

#### Example Response
```json
{
  "forms": [
    {
      "formId": "a0000001-1111-2222-3333-444455556666",
      "title": "Customer Satisfaction Survey",
      "slug": "acme-csat",
      "status": "PUBLISHED",
      "audienceType": "CUSTOMER",
      "anonymityMode": "ANONYMOUS_ONLY",
      "publishedAt": "2026-01-01T00:00:00.000Z",
      "createdAt": "2026-01-01T00:00:00.000Z",
      "responseCount": 125,
      "latestResponseAt": "2026-01-20T14:32:10.000Z",
      "averageRating": 4.65,
      "ratingScale": { "minRating": 1, "maxRating": 5 }
    }
  ],
  "pagination": {
    "totalItems": 1,
    "totalPages": 1,
    "currentPage": 1,
    "limit": 10
  }
}
```

---

## 3. Security & Multi-Tenancy Architecture

All analytics endpoints implement strict tenant containment:
1. **PostgreSQL RLS Transaction Scope**: Every query runs inside `withTenantContext`, setting `app.current_tenant_id` for PostgreSQL connection pooling safety. Client-supplied query parameters are never trusted to override tenant ownership.
2. **Zero Tenant Leakage**: Attempting to query `formId` belonging to another tenant immediately throws `404 Not Found` with identical messaging to non-existent forms, preventing tenant enumeration attacks.
3. **Deterministic Aggregation**: All sorting and aggregation algorithms apply secondary deterministic sort criteria (e.g. `formId` tie-breakers) to ensure stable paginated results.
4. **No Raw PII in Summaries**: Question text analytics compute aggregate counts and character lengths without returning respondent email addresses, names, or raw open-ended text.

---

## 4. Public Feedback Collection & Effective Default Rating Snapshots

To guarantee that historical responses remain permanently interpretable and immune to future question edits:
1. **Effective Default Rating Snapshots**: When a visitor submits public feedback for rating question types (`RATING`, `CSAT`, `NPS`, `LIKERT_SCALE`) where `validationRules` was omitted or null in the question definition, the collection engine (`FormsService.submitPublicFeedback`) automatically persists explicit scale defaults in `FeedbackAnswer.validationRulesSnapshot`:
   - `{ minRating: 1, maxRating: 5 }` for `RATING`, `CSAT`, and `LIKERT_SCALE`
   - `{ minRating: 0, maxRating: 10 }` for `NPS`
2. **Custom Scale Preservation**: Questions configured with custom bounds (e.g., `{ minRating: 0, maxRating: 10 }` for a 0–10 RATING question) snapshot their exact custom bounds.
3. **Legacy Snapshot Handling**: Answers created before snapshot persistence that have `null` validation rules are treated as unverified legacy records. They are excluded from verified scale aggregations rather than being arbitrarily coerced into default scales.

---

## 5. Database-Side SQL Aggregation & High-Volume Performance

When running against a live PostgreSQL database, `AnalyticsService` delegates aggregations to PostgreSQL via parameterized tagged-template `$queryRaw` executed directly within `withTenantContext(companyId)`:
1. **Overview & Ratings SQL Aggregations**: Response counts, rating sums, average ratings, and discrete score distributions are grouped and aggregated in the database engine using SQL `GROUP BY` and standard aggregation functions.
2. **Trend Series SQL Bucketing**: Daily, weekly, and monthly submission counts and scale-specific rating sums are aggregated per bucket in the database before zero-filling gaps in memory.
3. **Question-Level SQL Aggregation**: `GET /analytics/questions` deduplicates answer rows per `(questionId, responseId)` via `DISTINCT ON` ordered deterministically by `(createdAt ASC, id ASC)`, aggregates text lengths, verified rating distributions, single-choice options, safely flattened multiple-choice JSONB arrays (`GROUPING SETS` with `jsonb_typeof` guards), and yes/no counts in PostgreSQL without materializing individual `FeedbackAnswer` rows in Node.js.
4. **Forms Directory Sorting**: Paginated form listings with computed metrics (`responseCount`, `latestResponseAt`) are queried and ordered via SQL `ORDER BY ... LIMIT ... OFFSET`, ensuring bounded memory usage even for tenants with hundreds of thousands of feedback responses.
5. **Transparent In-Memory Fallback**: When PostgreSQL is unavailable (such as in lightweight unit and component test environments), an in-memory aggregation fallback runs identical logic against the tenant store, ensuring complete test coverage without requiring live database containers.

---

## 6. Response Explorer & CSV Export Endpoints (Phase 7.3 & 7.4)

Protected by the same multi-tenant security stack (`AuthGuard`, `TenantResolutionGuard`, `TenantMembershipGuard`, `TenantRoleGuard`) requiring `OWNER`, `ADMIN`, or `MANAGER` roles inside `withTenantContext`.

### `GET /api/v1/responses` (Alias: `GET /api/v1/tenant/responses`)
Returns paginated, filtered tenant feedback responses with strict anonymous identity stripping (`respondentName: null`, `respondentEmail: null` when `isAnonymous === true`, and `ipHash` / `respondentUserId` never projected).

#### Query Parameters
- `page` *(optional, integer, default `1`)*
- `limit` *(optional, integer, `1`–`100`, default `20`)*
- `formId` *(optional, UUID)* — verified to belong to active tenant (`404 Not Found` otherwise)
- `status` *(optional, enum)* — `'NEW' | 'IN_REVIEW' | 'IN_PROGRESS' | 'RESOLVED' | 'ARCHIVED'`
- `isAnonymous` *(optional, boolean string `'true'` / `'false'`)*
- `search` *(optional, max 100 chars)* — searches submission tokens, form titles, answer text/choice labels, and non-anonymous respondent fields (never matches hidden PII on anonymous submissions)
- `startDate` / `endDate` *(optional, ISO-8601 date)*
- `sortBy` *(optional, `'submittedAt' | 'status'`, default `'submittedAt'`)*
- `sortOrder` *(optional, `'asc' | 'desc'`, default `'desc'`)*

### `GET /api/v1/responses/:id` (Alias: `GET /api/v1/tenant/responses/:id`)
Returns full response metadata and ordered question answers preserving historical snapshots (`questionTitle`, `questionType`, `questionVersion`, `selectedOptions`, `validationRules`) with strict anonymous respondent masking. Cross-tenant or unknown IDs return `404 Not Found`.

### `GET /api/v1/responses/export` (Alias: `GET /api/v1/tenant/responses/export`)
Streams a UTF-8 BOM (`\uFEFF`) RFC 4180 CSV download (`Content-Type: text/csv; charset=utf-8`) processed in bounded database batches of `200` rows inside `withTenantContext`.
- Applies the exact active explorer/dashboard filters (`formId`, `status`, `isAnonymous`, `search`, `startDate`, `endDate`, `sortBy`, `sortOrder`).
- When `formId` is provided, emits one column per form question ordered by `orderIndex`.
- Neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`, including after leading whitespace) by prefixing `'`.
- Strips anonymous respondent PII identically to the UI endpoints.

### `GET /api/v1/analytics/forms/export` (Alias: `GET /api/v1/tenant/analytics/forms/export`)
Streams a UTF-8 BOM formula-safe CSV of filtered Form Analytics summaries (`sortBy`, `sortOrder`, `status`, `search`, `startDate`, `endDate`) using bounded pages inside `withTenantContext`.

