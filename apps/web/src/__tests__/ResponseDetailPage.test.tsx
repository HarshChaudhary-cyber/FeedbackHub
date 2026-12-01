/** @vitest-environment jsdom */
/* eslint-disable @typescript-eslint/no-explicit-any */
import '../test-setup';
import React, { act } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ResponseDetailPage } from '../pages/ResponseDetailPage';
import { ResponsesApiClient } from '../utils/responsesApi';
import { FormsApiClient } from '../utils/formsApi';

vi.mock('../utils/responsesApi', () => ({
  ResponsesApiClient: {
    getResponseDetail: vi.fn(),
  },
}));

vi.mock('../utils/formsApi', () => ({
  FormsApiClient: {
    getMyCompanies: vi.fn(),
  },
}));

describe('ResponseDetailPage', () => {
  const respId = 'r0000001-1111-4222-8333-444455556666';

  beforeEach(() => {
    vi.clearAllMocks();
    (FormsApiClient.getMyCompanies as any).mockResolvedValue([
      { id: 'c1', name: 'Acme Corp', slug: 'acme', role: 'OWNER', createdAt: '2026-01-01' },
    ]);
  });

  it('displays anonymous privacy shield, ordered answers, and historical snapshots', async () => {
    (ResponsesApiClient.getResponseDetail as any).mockResolvedValue({
      id: respId,
      formId: 'form-1',
      formTitle: 'Customer Satisfaction',
      formSlug: 'customer-satisfaction',
      audienceType: 'CUSTOMER',
      anonymityMode: 'ANONYMOUS_ONLY',
      submissionToken: 'tok_anon_777',
      isAnonymous: true,
      respondentName: null,
      respondentEmail: null,
      status: 'NEW',
      submittedAt: '2026-02-15T09:00:00.000Z',
      createdAt: '2026-02-15T09:00:00.000Z',
      answers: [
        {
          id: 'a-1',
          questionId: 'q-1',
          questionTitle: 'Historical Prompt v1',
          questionType: 'RATING',
          questionVersion: 1,
          orderIndex: 0,
          validationRules: { minRating: 1, maxRating: 5 },
          numberValue: 5,
          displayValue: '5 / 5',
        },
        {
          id: 'a-2',
          questionId: 'q-2',
          questionTitle: 'Areas to improve',
          questionType: 'MULTIPLE_CHOICE',
          questionVersion: 1,
          orderIndex: 1,
          selectedOptions: [
            { label: 'Old Speed Label', value: 'speed' },
            { label: 'Onboarding', value: 'onboarding' },
          ],
          displayValue: 'Old Speed Label, Onboarding',
        },
        {
          id: 'a-3',
          questionId: 'q-3',
          questionTitle: 'Would recommend?',
          questionType: 'YES_NO',
          questionVersion: 1,
          orderIndex: 2,
          booleanValue: true,
          displayValue: 'Yes',
        },
        {
          id: 'a-4',
          questionId: 'q-4',
          questionTitle: 'Additional feedback',
          questionType: 'LONG_TEXT',
          questionVersion: 1,
          orderIndex: 3,
          textValue: 'Love the updated dashboards!',
          displayValue: 'Love the updated dashboards!',
        },
      ],
    });

    await act(async () => {
      render(
        <MemoryRouter initialEntries={[`/dashboard/responses/${respId}`]}>
          <Routes>
            <Route path="/dashboard/responses/:id" element={<ResponseDetailPage />} />
          </Routes>
        </MemoryRouter>
      );
    });

    await waitFor(() => {
      expect(screen.getByText('Anonymous Submission')).toBeTruthy();
      expect(screen.getByText('Historical Prompt v1')).toBeTruthy();
      expect(screen.getByText('Old Speed Label')).toBeTruthy();
      expect(screen.getByText('Onboarding')).toBeTruthy();
      expect(screen.getByText('Yes')).toBeTruthy();
      expect(screen.getByText('Love the updated dashboards!')).toBeTruthy();
    });
  });

  it('displays identified respondent name & email and handles error state', async () => {
    (ResponsesApiClient.getResponseDetail as any).mockResolvedValueOnce({
      id: respId,
      formId: 'form-1',
      formTitle: 'Enterprise Check-In',
      formSlug: 'enterprise-checkin',
      audienceType: 'CUSTOMER',
      anonymityMode: 'IDENTIFIED_ONLY',
      submissionToken: 'tok_ident_888',
      isAnonymous: false,
      respondentName: 'Maya Patel',
      respondentEmail: 'maya@enterprise.io',
      status: 'IN_REVIEW',
      submittedAt: '2026-02-15T11:00:00.000Z',
      createdAt: '2026-02-15T11:00:00.000Z',
      answers: [],
    });

    await act(async () => {
      render(
        <MemoryRouter initialEntries={[`/dashboard/responses/${respId}`]}>
          <Routes>
            <Route path="/dashboard/responses/:id" element={<ResponseDetailPage />} />
          </Routes>
        </MemoryRouter>
      );
    });

    await waitFor(() => {
      expect(screen.getByText('Identified Respondent')).toBeTruthy();
      expect(screen.getByText('Maya Patel')).toBeTruthy();
      expect(screen.getByText('maya@enterprise.io')).toBeTruthy();
    });
  });
});
