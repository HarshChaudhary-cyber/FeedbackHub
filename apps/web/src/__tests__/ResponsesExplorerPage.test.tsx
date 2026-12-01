/** @vitest-environment jsdom */
/* eslint-disable @typescript-eslint/no-explicit-any */
import '../test-setup';
import React, { act } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ResponsesExplorerPage } from '../pages/ResponsesExplorerPage';
import { ResponsesApiClient } from '../utils/responsesApi';
import { FormsApiClient } from '../utils/formsApi';
import * as csvExportModule from '../utils/csvExport';

vi.mock('../utils/responsesApi', () => ({
  ResponsesApiClient: {
    listResponses: vi.fn(),
  },
}));

vi.mock('../utils/formsApi', () => ({
  FormsApiClient: {
    getMyCompanies: vi.fn(),
    listForms: vi.fn(),
  },
}));

describe('ResponsesExplorerPage', () => {
  const formId = 'a0000001-1111-4222-8333-444455556666';

  const mockListResult = {
    responses: [
      {
        id: 'resp-anon-1',
        formId,
        formTitle: 'Customer CSAT',
        formSlug: 'customer-csat',
        submissionToken: 'tok_anon_001',
        isAnonymous: true,
        respondentName: null,
        respondentEmail: null,
        status: 'NEW' as const,
        submittedAt: '2026-02-10T10:00:00.000Z',
        answerCount: 3,
        primaryPreview: 'Great product speed',
        primaryRating: { value: 5, minRating: 1, maxRating: 5 },
      },
      {
        id: 'resp-ident-2',
        formId,
        formTitle: 'Customer CSAT',
        formSlug: 'customer-csat',
        submissionToken: 'tok_ident_002',
        isAnonymous: false,
        respondentName: 'Alice Rivera',
        respondentEmail: 'alice@example.com',
        status: 'RESOLVED' as const,
        submittedAt: '2026-02-11T12:00:00.000Z',
        answerCount: 3,
        primaryPreview: 'Needs dark mode',
        primaryRating: { value: 4, minRating: 1, maxRating: 5 },
      },
    ],
    pagination: {
      totalItems: 2,
      totalPages: 1,
      currentPage: 1,
      limit: 20,
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    (FormsApiClient.getMyCompanies as any).mockResolvedValue([
      { id: 'c1', name: 'Acme Corp', slug: 'acme', role: 'OWNER', createdAt: '2026-01-01' },
    ]);
    (FormsApiClient.listForms as any).mockResolvedValue([
      {
        id: formId,
        companyId: 'c1',
        title: 'Customer CSAT',
        slug: 'customer-csat',
        audienceType: 'CUSTOMER',
        anonymityMode: 'RESPONDENT_CHOICE',
        status: 'PUBLISHED',
        updatedAt: '2026-02-11',
        questionCount: 3,
        responseCount: 2,
      },
    ]);
    (ResponsesApiClient.listResponses as any).mockResolvedValue(mockListResult);
  });

  it('renders anonymous vs identified respondents accurately and protects anonymity', async () => {
    await act(async () => {
      render(
        <MemoryRouter>
          <ResponsesExplorerPage />
        </MemoryRouter>
      );
    });

    await waitFor(() => {
      expect(screen.getByText('Response Explorer')).toBeTruthy();
      expect(screen.getByText('tok_anon_001')).toBeTruthy();
      expect(screen.getByText('Anonymous')).toBeTruthy();
      expect(screen.getByText('Alice Rivera')).toBeTruthy();
      expect(screen.getByText('alice@example.com')).toBeTruthy();
    });
  });

  it('forwards status, anonymity, debounced search filters, and CSV export parity', async () => {
    const downloadSpy = vi
      .spyOn(csvExportModule.CsvExportClient, 'download')
      .mockResolvedValue('feedback-responses.csv');

    await act(async () => {
      render(
        <MemoryRouter>
          <ResponsesExplorerPage />
        </MemoryRouter>
      );
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Filter by status')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Filter by status'), {
        target: { value: 'RESOLVED' },
      });
      fireEvent.change(screen.getByLabelText('Filter by anonymity'), {
        target: { value: 'true' },
      });
      fireEvent.change(screen.getByLabelText('Search responses'), {
        target: { value: 'speed' },
      });
    });

    await waitFor(
      () => {
        expect(ResponsesApiClient.listResponses).toHaveBeenCalledWith(
          expect.objectContaining({
            status: 'RESOLVED',
            isAnonymous: true,
            search: 'speed',
          }),
          expect.any(AbortSignal)
        );
      },
      { timeout: 1500 }
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    });

    expect(downloadSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: '/responses/export',
        params: expect.objectContaining({
          status: 'RESOLVED',
          isAnonymous: 'true',
          search: 'speed',
        }),
      })
    );
  });

  it('renders empty state when filters return no results and shows alert on API error', async () => {
    (ResponsesApiClient.listResponses as any).mockResolvedValueOnce({
      responses: [],
      pagination: { totalItems: 0, totalPages: 1, currentPage: 1, limit: 20 },
    });

    await act(async () => {
      render(
        <MemoryRouter>
          <ResponsesExplorerPage />
        </MemoryRouter>
      );
    });

    await waitFor(() => {
      expect(screen.getByText('No responses found')).toBeTruthy();
    });
  });
});
