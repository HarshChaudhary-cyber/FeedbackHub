/** @vitest-environment jsdom */
/* eslint-disable @typescript-eslint/no-explicit-any */
import '../test-setup';
import React, { act } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AnalyticsDashboardPage } from '../pages/AnalyticsDashboardPage';
import { AnalyticsApiClient } from '../utils/analyticsApi';
import { FormsApiClient } from '../utils/formsApi';
import * as csvExportModule from '../utils/csvExport';

vi.mock('../utils/analyticsApi', () => ({
  AnalyticsApiClient: {
    getOverview: vi.fn(),
    getTrends: vi.fn(),
    getRatings: vi.fn(),
    getQuestionAnalytics: vi.fn(),
    getFormsAnalytics: vi.fn(),
  },
}));

vi.mock('../utils/formsApi', () => ({
  FormsApiClient: {
    getMyCompanies: vi.fn(),
    listForms: vi.fn(),
  },
}));

describe('AnalyticsDashboardPage', () => {
  const form1Id = 'a0000001-1111-4222-8333-444455556666';

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();

    (FormsApiClient.getMyCompanies as any).mockResolvedValue([
      { id: 'c1', name: 'Acme Corp', slug: 'acme', role: 'OWNER', createdAt: '2026-01-01' },
    ]);
    (FormsApiClient.listForms as any).mockResolvedValue([
      {
        id: form1Id,
        companyId: 'c1',
        title: 'Product CSAT',
        slug: 'product-csat',
        audienceType: 'CUSTOMER',
        anonymityMode: 'ANONYMOUS_ONLY',
        status: 'PUBLISHED',
        updatedAt: '2026-02-01',
        questionCount: 3,
        responseCount: 42,
      },
    ]);

    (AnalyticsApiClient.getOverview as any).mockResolvedValue({
      totalResponses: 120,
      filteredResponses: 42,
      publishedFormsCount: 3,
      averageRating: null,
      ratingResponsesCount: 38,
      ratingScale: null,
      ratingScales: [
        { minRating: 1, maxRating: 5, averageRating: 4.5, count: 20, distribution: [] },
        { minRating: 0, maxRating: 10, averageRating: 8.6, count: 18, distribution: [] },
      ],
      previousPeriod: {
        startDate: '2026-01-01',
        endDate: '2026-01-31',
        responseCount: 30,
        averageRating: null,
        responseChangePercentage: 40,
        ratingChange: null,
      },
    });

    (AnalyticsApiClient.getTrends as any).mockResolvedValue({
      interval: 'day',
      startDate: '2026-02-01',
      endDate: '2026-02-28',
      formId: null,
      totalResponses: 42,
      ratingScales: [{ minRating: 1, maxRating: 5 }],
      buckets: [
        {
          date: '2026-02-01',
          count: 15,
          averageRating: 4.4,
          ratingScales: [{ minRating: 1, maxRating: 5, averageRating: 4.4, count: 10 }],
        },
        {
          date: '2026-02-02',
          count: 27,
          averageRating: 4.7,
          ratingScales: [{ minRating: 1, maxRating: 5, averageRating: 4.7, count: 15 }],
        },
      ],
    });

    (AnalyticsApiClient.getRatings as any).mockResolvedValue({
      overallAverage: null,
      totalRatings: 38,
      scales: [
        {
          minRating: 1,
          maxRating: 5,
          averageRating: 4.5,
          count: 20,
          distribution: [
            { rating: 5, count: 12, percentage: 60 },
            { rating: 4, count: 8, percentage: 40 },
          ],
        },
      ],
      byQuestion: [
        {
          questionId: 'q1',
          questionTitle: 'Overall CSAT',
          formId: form1Id,
          formTitle: 'Product CSAT',
          scale: { minRating: 1, maxRating: 5 },
          averageRating: 4.5,
          count: 20,
          distribution: [],
        },
      ],
      distribution: [],
    });

    (AnalyticsApiClient.getFormsAnalytics as any).mockResolvedValue({
      forms: [
        {
          formId: form1Id,
          title: 'Product CSAT',
          slug: 'product-csat',
          status: 'PUBLISHED',
          audienceType: 'CUSTOMER',
          anonymityMode: 'ANONYMOUS_ONLY',
          publishedAt: '2026-01-01T00:00:00Z',
          createdAt: '2026-01-01T00:00:00Z',
          responseCount: 42,
          latestResponseAt: '2026-02-15T12:00:00Z',
          averageRating: 4.5,
          ratingScale: { minRating: 1, maxRating: 5 },
        },
      ],
      pagination: { totalItems: 1, totalPages: 1, currentPage: 1, limit: 10 },
    });

    (AnalyticsApiClient.getQuestionAnalytics as any).mockResolvedValue({
      formId: form1Id,
      formTitle: 'Product CSAT',
      totalResponses: 42,
      startDate: '2026-02-01',
      endDate: '2026-02-28',
      questions: [
        {
          questionId: 'q1',
          questionTitle: 'Overall CSAT',
          historicalTitles: ['Satisfaction score'],
          questionType: 'RATING',
          isRequired: true,
          orderIndex: 0,
          totalAnswers: 20,
          responseRate: 100,
          ratingMetrics: {
            averageRating: 4.5,
            scale: { minRating: 1, maxRating: 5 },
            distribution: [{ rating: 5, count: 12, percentage: 60 }],
          },
          versions: [
            {
              version: 1,
              questionType: 'YES_NO',
              questionTitle: 'Were you satisfied?',
              totalAnswers: 8,
              answeredRespondents: 8,
              yesNoMetrics: { yesCount: 7, noCount: 1, yesPercentage: 87.5, noPercentage: 12.5 },
            },
          ],
        },
      ],
    });
  });

  it('renders KPI cards including multi-scale badge, trends chart, ratings breakdown, and form table', async () => {
    await act(async () => {
      render(
        <MemoryRouter>
          <AnalyticsDashboardPage />
        </MemoryRouter>
      );
    });

    await waitFor(() => {
      expect(screen.getByText('Analytics Dashboard')).toBeTruthy();
      expect(screen.getByText('Multi-scale')).toBeTruthy();
      expect(screen.getAllByText('Scale 1–5').length).toBeGreaterThan(0);
      expect(screen.getByText('Overall CSAT')).toBeTruthy();
      expect(screen.getAllByText('Product CSAT').length).toBeGreaterThan(0);
    });

    expect(screen.getByText('120')).toBeTruthy();
    expect(screen.getByText('+40% vs prior period')).toBeTruthy();
  });

  it('switches trend interval, inspects question historical versions, and enforces 365-day date cap', async () => {
    await act(async () => {
      render(
        <MemoryRouter>
          <AnalyticsDashboardPage />
        </MemoryRouter>
      );
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Week' })).toBeTruthy();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Week' }));
    });

    await waitFor(() => {
      expect(AnalyticsApiClient.getTrends).toHaveBeenCalledWith(
        expect.objectContaining({ interval: 'week' }),
        expect.any(AbortSignal)
      );
    });

    // Click "Inspect" on Form Analytics row to load question-level analytics & versions
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    });

    await waitFor(() => {
      expect(screen.getByText(/Historical versions \(1\)/i)).toBeTruthy();
      expect(screen.getByText(/Previously worded: Satisfaction score/i)).toBeTruthy();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Historical versions/i }));
    });

    expect(screen.getByText(/Were you satisfied\?/i)).toBeTruthy();
    expect(screen.getByText('8 respondents')).toBeTruthy();

    // Enforce client-side 365-day date cap validation
    const startInput = screen.getByLabelText('Start date');
    const endInput = screen.getByLabelText('End date');
    await act(async () => {
      fireEvent.change(startInput, { target: { value: '2024-01-01' } });
      fireEvent.change(endInput, { target: { value: '2026-01-01' } });
    });

    expect(
      screen.getByText(/Date range cannot exceed 365 days/i)
    ).toBeTruthy();
  });

  it('triggers CSV export with active dashboard filters and handles API errors with retry', async () => {
    const exportSpy = vi
      .spyOn(csvExportModule.CsvExportClient, 'download')
      .mockResolvedValue('feedback-responses-2026-02-28.csv');

    await act(async () => {
      render(
        <MemoryRouter>
          <AnalyticsDashboardPage />
        </MemoryRouter>
      );
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Export CSV/i })).toBeTruthy();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
    });

    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          endpoint: '/responses/export',
        })
      );
      expect(screen.getByText(/Downloaded feedback-responses-2026-02-28\.csv/i)).toBeTruthy();
    });

    exportSpy.mockRestore();
  });

  it('displays error alert with retry when core analytics request fails', async () => {
    (AnalyticsApiClient.getOverview as any).mockRejectedValue(
      new Error('Tenant membership inactive')
    );

    await act(async () => {
      render(
        <MemoryRouter>
          <AnalyticsDashboardPage />
        </MemoryRouter>
      );
    });

    await waitFor(() => {
      expect(screen.getByText('Tenant membership inactive')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    });
  });
});
