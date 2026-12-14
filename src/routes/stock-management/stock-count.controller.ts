import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';
import { PaginationQuery } from 'src/common/dto/pagination.dto';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { Permissions } from 'src/common/permission/permission.decorator';
import { PermissionsGuard } from 'src/common/permission/permission.guard';
import {
  ResponseMessage,
  ResponseResultCode,
} from 'src/common/response/response.decorator';
import { ResponseInterceptor } from 'src/common/response/response.interceptor';
import {
  SaveStockCountLineDto,
  StartStockCountDto,
} from './dtos/stock-count.dto';
import { StockCountService } from './services/stock-count.service';

@Controller('stock-management/stock-counts')
@UseGuards(PermissionsGuard)
@UseInterceptors(ResponseInterceptor)
export class StockCountController {
  constructor(private readonly service: StockCountService) {}

  @Get('current')
  @Permissions('view:stock-detail')
  @ResponseResultCode('2000')
  @ResponseMessage('Current stock count loaded')
  current(@Req() req: Request) {
    return this.service.getCurrent(this.requireUser(req));
  }

  @Get()
  @Permissions('view:stock-detail')
  @ResponseResultCode('2000')
  @ResponseMessage('Stock count history loaded')
  list(@Query() query: PaginationQuery, @Req() req: Request) {
    return this.service.list(this.requireUser(req), query);
  }

  @Get(':countNo')
  @Permissions('view:stock-detail')
  @ResponseResultCode('2000')
  @ResponseMessage('Stock count loaded')
  getByNo(@Param('countNo') countNo: string, @Req() req: Request) {
    return this.service.getByNo(countNo, this.requireUser(req));
  }

  @Post()
  @Permissions('update:stock')
  @ResponseResultCode('2001')
  @ResponseMessage('Stock count started')
  start(@Body() dto: StartStockCountDto, @Req() req: Request) {
    return this.service.start(this.requireUser(req), dto);
  }

  @Patch(':countNo/lines/:productId')
  @Permissions('update:stock')
  @ResponseResultCode('2000')
  @ResponseMessage('Stock count line saved')
  saveLine(
    @Param('countNo') countNo: string,
    @Param('productId') productId: string,
    @Body() dto: SaveStockCountLineDto,
    @Req() req: Request,
  ) {
    return this.service.saveLine(
      countNo,
      productId,
      dto,
      this.requireUser(req),
    );
  }

  @Post(':countNo/complete')
  @Permissions('update:stock')
  @ResponseResultCode('2000')
  @ResponseMessage('Stock count completed')
  complete(@Param('countNo') countNo: string, @Req() req: Request) {
    return this.service.complete(countNo, this.requireUser(req));
  }

  @Post(':countNo/cancel')
  @Permissions('update:stock')
  @ResponseResultCode('2000')
  @ResponseMessage('Stock count cancelled')
  cancel(@Param('countNo') countNo: string, @Req() req: Request) {
    return this.service.cancel(countNo, this.requireUser(req));
  }

  private requireUser(req: Request) {
    if (!req.authUser)
      throw new BusinessException('4013', 'No auth user found');
    return req.authUser;
  }
}
