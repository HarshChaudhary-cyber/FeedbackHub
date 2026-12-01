import {
  Controller,
  Get,
  Optional,
  Param,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response as ExpressResponse } from 'express';
import type {
  PaginatedResponsesResponse,
  ResponseDetailResponse,
} from '@feedbackhub/types';
import { AuthGuard } from '../auth/auth.guard';
import { TenantResolutionGuard } from '../tenant/guards/tenant-resolution.guard';
import { TenantMembershipGuard } from '../tenant/guards/tenant-membership.guard';
import { TenantRoleGuard } from '../tenant/guards/tenant-role.guard';
import { CurrentTenant } from '../tenant/decorators/current-tenant.decorator';
import { RequireRoles } from '../tenant/decorators/roles.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { ResponsesService } from './responses.service';
import {
  ResponseExportQueryDto,
  ResponseListQueryDto,
} from './dto/responses.dto';

@ApiTags('Responses')
@ApiCookieAuth()
@UseGuards(AuthGuard, TenantResolutionGuard, TenantMembershipGuard, TenantRoleGuard)
@RequireRoles('OWNER', 'ADMIN', 'MANAGER')
@Controller(['responses', 'tenant/responses'])
export class ResponsesController {
  private readonly responsesService: ResponsesService;

  constructor(
    @Optional() responsesService?: ResponsesService,
    @Optional() prismaService?: PrismaService
  ) {
    this.responsesService =
      responsesService || new ResponsesService(prismaService || new PrismaService());
  }

  @Get()
  @ApiOperation({
    summary: 'List paginated tenant feedback responses with filters and search',
  })
  @ApiResponse({ status: 200, description: 'Responses returned successfully' })
  @ApiResponse({ status: 400, description: 'Invalid query parameters' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - insufficient role permissions' })
  @ApiResponse({ status: 404, description: 'Filtered form not found in tenant' })
  async listResponses(
    @CurrentTenant('companyId') companyId: string,
    @Query() query: ResponseListQueryDto
  ): Promise<PaginatedResponsesResponse> {
    return this.responsesService.listResponses(companyId, query);
  }

  @Get('export')
  @ApiOperation({
    summary: 'Export filtered tenant responses as a formula-safe UTF-8 CSV file',
  })
  @ApiProduces('text/csv')
  @ApiResponse({ status: 200, description: 'CSV export stream returned successfully' })
  @ApiResponse({ status: 400, description: 'Invalid export query parameters' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 403, description: 'Forbidden - insufficient role permissions' })
  @ApiResponse({ status: 404, description: 'Filtered form not found in tenant' })
  async exportResponses(
    @CurrentTenant('companyId') companyId: string,
    @Query() query: ResponseExportQueryDto,
    @Res() res: ExpressResponse
  ): Promise<void> {
    await this.responsesService.buildResponsesCsv(companyId, query, {
      onHeadersReady: (filename) => {
        res.status(200);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
      onChunk: (chunk) => {
        res.write(chunk);
      },
    });
    res.end();
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get complete response detail with historical snapshots and anonymity protection',
  })
  @ApiParam({ name: 'id', description: 'Response UUID' })
  @ApiResponse({ status: 200, description: 'Response detail returned successfully' })
  @ApiResponse({ status: 400, description: 'Invalid response ID' })
  @ApiResponse({ status: 404, description: 'Response not found in tenant' })
  async getResponseDetail(
    @CurrentTenant('companyId') companyId: string,
    @Param('id') responseId: string
  ): Promise<ResponseDetailResponse> {
    return this.responsesService.getResponseDetail(companyId, responseId);
  }
}
