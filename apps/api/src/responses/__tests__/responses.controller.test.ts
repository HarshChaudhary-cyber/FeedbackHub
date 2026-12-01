/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { ResponsesController } from '../responses.controller';
import { ResponsesService } from '../responses.service';
import { TenantRoleGuard } from '../../tenant/guards/tenant-role.guard';
import { TENANT_ROLES_KEY } from '../../tenant/decorators/roles.decorator';
import { AuthGuard } from '../../auth/auth.guard';
import { TenantResolutionGuard } from '../../tenant/guards/tenant-resolution.guard';
import { TenantMembershipGuard } from '../../tenant/guards/tenant-membership.guard';

describe('ResponsesController', () => {
  let controller: ResponsesController;
  let service: ResponsesService;

  const companyId = 'comp-1111-2222-3333-444455556666';
  const respId = 'r0000001-1111-4222-8333-444455556666';

  beforeEach(() => {
    service = {
      listResponses: vi.fn().mockResolvedValue({
        responses: [],
        pagination: { totalItems: 0, totalPages: 1, currentPage: 1, limit: 20 },
      }),
      getResponseDetail: vi.fn().mockResolvedValue({
        id: respId,
        answers: [],
      }),
      buildResponsesCsv: vi.fn().mockImplementation(async (_cid, _q, callbacks) => {
        callbacks.onHeadersReady?.('feedback-responses-2026-02-01.csv');
        callbacks.onChunk('Response ID,Status\r\n');
        callbacks.onChunk(`${respId},NEW\r\n`);
        return { filename: 'feedback-responses-2026-02-01.csv', rowCount: 1 };
      }),
    } as unknown as ResponsesService;

    controller = new ResponsesController(service);
  });

  it('delegates listResponses and getResponseDetail to service', async () => {
    const query = { page: 2, limit: 10, search: 'bug' };
    await controller.listResponses(companyId, query);
    expect(service.listResponses).toHaveBeenCalledWith(companyId, query);

    await controller.getResponseDetail(companyId, respId);
    expect(service.getResponseDetail).toHaveBeenCalledWith(companyId, respId);
  });

  it('streams CSV export with proper download & security headers', async () => {
    const headers: Record<string, string> = {};
    let statusCode = 0;
    const written: string[] = [];
    let ended = false;

    const mockRes: any = {
      status: vi.fn((code: number) => {
        statusCode = code;
      }),
      setHeader: vi.fn((k: string, v: string) => {
        headers[k] = v;
      }),
      write: vi.fn((chunk: string) => {
        written.push(chunk);
        return true;
      }),
      end: vi.fn(() => {
        ended = true;
      }),
    };

    await controller.exportResponses(companyId, { status: 'NEW' }, mockRes);

    expect(statusCode).toBe(200);
    expect(headers['Content-Type']).toBe('text/csv; charset=utf-8');
    expect(headers['Content-Disposition']).toBe(
      'attachment; filename="feedback-responses-2026-02-01.csv"'
    );
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(written.join('')).toContain(respId);
    expect(ended).toBe(true);
  });

  it('requires Auth, TenantResolution, TenantMembership, TenantRole guards and OWNER/ADMIN/MANAGER roles', () => {
    const reflector = new Reflector();
    const roles = reflector.getAllAndOverride<string[]>(TENANT_ROLES_KEY, [
      ResponsesController,
    ]);
    expect(roles).toEqual(['OWNER', 'ADMIN', 'MANAGER']);

    const guards = Reflect.getMetadata('__guards__', ResponsesController);
    expect(guards).toEqual([
      AuthGuard,
      TenantResolutionGuard,
      TenantMembershipGuard,
      TenantRoleGuard,
    ]);

    const roleGuard = new TenantRoleGuard(reflector);
    const makeCtx = (role: string): ExecutionContext =>
      ({
        getHandler: () => ResponsesController.prototype.listResponses,
        getClass: () => ResponsesController,
        switchToHttp: () => ({
          getRequest: () => ({ tenant: { membershipRole: role } }),
        }),
      }) as any;

    expect(roleGuard.canActivate(makeCtx('OWNER'))).toBe(true);
    expect(roleGuard.canActivate(makeCtx('ADMIN'))).toBe(true);
    expect(roleGuard.canActivate(makeCtx('MANAGER'))).toBe(true);
    expect(() => roleGuard.canActivate(makeCtx('VIEWER'))).toThrow();
  });
});
