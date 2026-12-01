import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { ProtectedRoute } from '../components/auth/ProtectedRoute';
import { RedirectIfAuthenticated } from '../components/auth/RedirectIfAuthenticated';
import { MarketingLayout } from '../components/layout/MarketingLayout';
import { HomePage } from '../pages/HomePage';
import { FeaturesPage } from '../pages/FeaturesPage';
import { SolutionsPage } from '../pages/SolutionsPage';
import { PricingPage } from '../pages/PricingPage';
import { AboutPage } from '../pages/AboutPage';
import { ContactPage } from '../pages/ContactPage';
import { SecurityPage } from '../pages/SecurityPage';
import { PrivacyPage } from '../pages/PrivacyPage';
import { TermsPage } from '../pages/TermsPage';
import { LoginPage } from '../pages/LoginPage';
import { RegisterPage } from '../pages/RegisterPage';
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage';
import { ResetPasswordPage } from '../pages/ResetPasswordPage';
import { VerifyEmailPage } from '../pages/VerifyEmailPage';
import { AccountProfilePage } from '../pages/AccountProfilePage';
import { FormsListPage } from '../pages/FormsListPage';
import { FormBuilderPage } from '../pages/FormBuilderPage';
import { FormPreviewPage } from '../pages/FormPreviewPage';
import { PublicFormPage } from '../pages/PublicFormPage';
import { AnalyticsDashboardPage } from '../pages/AnalyticsDashboardPage';
import { ResponsesExplorerPage } from '../pages/ResponsesExplorerPage';
import { ResponseDetailPage } from '../pages/ResponseDetailPage';
import { NotFoundPage } from '../pages/NotFoundPage';

export const AppRouter: React.FC = () => {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* Public Respondent Form Submission Page (Clean standalone shell) */}
          <Route path="/f/:slug" element={<PublicFormPage />} />

          {/* Protected Feedback Form Builder & Dashboard */}
          <Route
            path="/dashboard/forms"
            element={
              <ProtectedRoute>
                <FormsListPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/forms"
            element={
              <ProtectedRoute>
                <FormsListPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/forms/new"
            element={
              <ProtectedRoute>
                <FormBuilderPage isNew />
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/forms/:id/edit"
            element={
              <ProtectedRoute>
                <FormBuilderPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/forms/:id/preview"
            element={
              <ProtectedRoute>
                <FormPreviewPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/analytics"
            element={
              <ProtectedRoute>
                <AnalyticsDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/responses"
            element={
              <ProtectedRoute>
                <ResponsesExplorerPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/responses/:id"
            element={
              <ProtectedRoute>
                <ResponseDetailPage />
              </ProtectedRoute>
            }
          />

          <Route element={<MarketingLayout />}>
            {/* Public Marketing Pages */}
            <Route path="/" element={<HomePage />} />
            <Route path="/features" element={<FeaturesPage />} />
            <Route path="/solutions" element={<SolutionsPage />} />
            <Route path="/pricing" element={<PricingPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/security" element={<SecurityPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/terms" element={<TermsPage />} />

            {/* Authentication Pages (redirect if already logged in) */}
            <Route
              path="/login"
              element={
                <RedirectIfAuthenticated>
                  <LoginPage />
                </RedirectIfAuthenticated>
              }
            />
            <Route
              path="/register"
              element={
                <RedirectIfAuthenticated>
                  <RegisterPage />
                </RedirectIfAuthenticated>
              }
            />
            <Route
              path="/forgot-password"
              element={
                <RedirectIfAuthenticated>
                  <ForgotPasswordPage />
                </RedirectIfAuthenticated>
              }
            />

            {/* Token-based flows */}
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />

            {/* Protected Account Management */}
            <Route
              path="/account"
              element={
                <ProtectedRoute>
                  <AccountProfilePage />
                </ProtectedRoute>
              }
            />

            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
};
