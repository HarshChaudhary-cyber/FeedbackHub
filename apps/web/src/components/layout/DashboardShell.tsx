import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  BarChart3,
  Building2,
  ClipboardList,
  Inbox,
  UserCircle2,
} from 'lucide-react';
import type { UserCompanyItem } from '@feedbackhub/types';
import { FormsApiClient } from '../../utils/formsApi';
import {
  getActiveCompanySlug,
  setActiveCompanySlug,
} from '../../utils/apiBase';

export interface DashboardShellProps {
  title: string;
  subtitle?: string;
  headerActions?: React.ReactNode;
  companies?: UserCompanyItem[];
  activeCompanySlug?: string;
  onCompanyChange?: (slug: string) => void;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  {
    to: '/dashboard/forms',
    label: 'Forms',
    icon: ClipboardList,
    matches: (pathname: string) =>
      pathname === '/forms' || pathname.startsWith('/dashboard/forms'),
  },
  {
    to: '/dashboard/analytics',
    label: 'Analytics',
    icon: BarChart3,
    matches: (pathname: string) => pathname.startsWith('/dashboard/analytics'),
  },
  {
    to: '/dashboard/responses',
    label: 'Responses',
    icon: Inbox,
    matches: (pathname: string) => pathname.startsWith('/dashboard/responses'),
  },
];

export function DashboardShell({
  title,
  subtitle,
  headerActions,
  companies: controlledCompanies,
  activeCompanySlug: controlledSlug,
  onCompanyChange,
  children,
}: DashboardShellProps) {
  const location = useLocation();
  const [internalCompanies, setInternalCompanies] = useState<UserCompanyItem[]>([]);
  const [internalSlug, setInternalSlug] = useState<string>(
    () => getActiveCompanySlug() || ''
  );

  const companies = controlledCompanies ?? internalCompanies;
  const activeSlug = controlledSlug ?? internalSlug;

  useEffect(() => {
    if (controlledCompanies) return;
    let cancelled = false;
    FormsApiClient.getMyCompanies()
      .then((list) => {
        if (cancelled) return;
        setInternalCompanies(list);
        if (list.length > 0) {
          const saved = getActiveCompanySlug();
          const matched = list.find((c) => c.slug === saved) || list[0];
          if (matched && matched.slug !== internalSlug) {
            setInternalSlug(matched.slug);
            setActiveCompanySlug(matched.slug);
          }
        }
      })
      .catch(() => {
        // Handled cleanly by page-level data requests if session is invalid
      });
    return () => {
      cancelled = true;
    };
  }, [controlledCompanies, internalSlug]);

  const handleSelectCompany = (slug: string) => {
    setActiveCompanySlug(slug);
    if (controlledSlug === undefined) {
      setInternalSlug(slug);
    }
    onCompanyChange?.(slug);
  };

  return (
    <div className="min-h-screen bg-surface-main text-content-main flex flex-col">
      {/* Persistent Top Workspace Bar */}
      <header className="sticky top-0 z-30 border-b border-border bg-surface-card/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-6 min-w-0">
              <Link
                to="/dashboard/forms"
                className="flex items-center gap-2.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-primary rounded-xl"
              >
                <span className="h-9 w-9 rounded-xl bg-gradient-to-br from-brand-primary to-brand-secondary text-white font-bold text-sm flex items-center justify-center shadow-glow-purple">
                  FH
                </span>
                <span className="font-bold text-base tracking-tight text-content-main hidden sm:inline">
                  FeedbackHub
                </span>
              </Link>

              <nav
                aria-label="Workspace navigation"
                className="hidden md:flex items-center gap-1 rounded-xl bg-surface-main p-1 border border-border"
              >
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = item.matches(location.pathname);
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      aria-current={active ? 'page' : undefined}
                      className={`inline-flex items-center gap-2 rounded-[10px] px-3.5 py-1.5 text-sm font-medium transition-smooth ${
                        active
                          ? 'bg-surface-card text-brand-primary shadow-soft-sm border border-border/60'
                          : 'text-content-secondary hover:text-content-main'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {companies.length > 0 && (
                <div className="flex items-center gap-2 rounded-[14px] border border-border bg-surface-main px-3 py-1.5">
                  <Building2
                    className="w-4 h-4 text-content-secondary shrink-0"
                    aria-hidden="true"
                  />
                  <select
                    aria-label="Active workspace"
                    value={activeSlug}
                    onChange={(e) => handleSelectCompany(e.target.value)}
                    className="bg-transparent text-xs sm:text-sm font-medium text-content-main focus:outline-none cursor-pointer pr-1"
                  >
                    {companies.map((c) => (
                      <option key={c.id} value={c.slug}>
                        {c.name} ({c.role})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <Link
                to="/account"
                className="inline-flex items-center gap-1.5 rounded-[12px] border border-border bg-surface-card px-3 py-1.5 text-xs sm:text-sm font-medium text-content-secondary hover:text-content-main hover:bg-surface-main transition-smooth"
              >
                <UserCircle2 className="w-4 h-4" aria-hidden="true" />
                <span className="hidden sm:inline">Account</span>
              </Link>
            </div>
          </div>

          {/* Mobile Workspace Tabs */}
          <nav
            aria-label="Mobile workspace navigation"
            className="flex md:hidden items-center gap-1 pb-2.5 overflow-x-auto"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.matches(location.pathname);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-smooth ${
                    active
                      ? 'bg-brand-primary/10 text-brand-primary border border-brand-primary/20'
                      : 'text-content-secondary hover:text-content-main bg-surface-main border border-border'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-content-main truncate">
              {title}
            </h1>
            {subtitle && (
              <p className="mt-1 text-sm text-content-secondary leading-relaxed">
                {subtitle}
              </p>
            )}
          </div>
          {headerActions && (
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {headerActions}
            </div>
          )}
        </div>

        {children}
      </main>
    </div>
  );
}
