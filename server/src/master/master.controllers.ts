import { Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  SalesSite,
  SalesSiteDocument,
  Factory,
  FactoryDocument,
  CourierRule,
  CourierRuleDocument,
  EncodeRule,
  EncodeRuleDocument,
} from './master.schemas';
import { CrudService } from './generic.service';

@Controller('api/sales-sites')
export class SalesSitesController {
  private readonly crud: CrudService<SalesSite>;
  constructor(@InjectModel(SalesSite.name) model: Model<SalesSiteDocument>) {
    this.crud = new CrudService(model);
  }
  @Get() list() {
    return this.crud.list();
  }
  @Post() create(@Body() body: any) {
    return this.crud.create(body);
  }
  @Put(':id') update(@Param('id') id: string, @Body() body: any) {
    return this.crud.update(id, body);
  }
  @Delete(':id') remove(@Param('id') id: string) {
    return this.crud.remove(id);
  }
}

@Controller('api/factories')
export class FactoriesController {
  private readonly crud: CrudService<Factory>;
  constructor(@InjectModel(Factory.name) model: Model<FactoryDocument>) {
    this.crud = new CrudService(model);
  }
  @Get() list() {
    return this.crud.list();
  }
  @Post() create(@Body() body: any) {
    return this.crud.create(body);
  }
  @Put(':id') update(@Param('id') id: string, @Body() body: any) {
    return this.crud.update(id, body);
  }
  @Delete(':id') remove(@Param('id') id: string) {
    return this.crud.remove(id);
  }
}

@Controller('api/courier-rules')
export class CourierRulesController {
  private readonly crud: CrudService<CourierRule>;
  constructor(@InjectModel(CourierRule.name) model: Model<CourierRuleDocument>) {
    this.crud = new CrudService(model);
  }
  @Get() list() {
    return this.crud.list();
  }
  @Post() create(@Body() body: any) {
    return this.crud.create(body);
  }
  @Put(':id') update(@Param('id') id: string, @Body() body: any) {
    return this.crud.update(id, body);
  }
  @Delete(':id') remove(@Param('id') id: string) {
    return this.crud.remove(id);
  }
}

@Controller('api/encode-rules')
export class EncodeRulesController {
  private readonly crud: CrudService<EncodeRule>;
  constructor(@InjectModel(EncodeRule.name) model: Model<EncodeRuleDocument>) {
    this.crud = new CrudService(model);
  }
  @Get() list() {
    return this.crud.list();
  }
  @Post() create(@Body() body: any) {
    return this.crud.create(body);
  }
  @Put(':id') update(@Param('id') id: string, @Body() body: any) {
    return this.crud.update(id, body);
  }
  @Delete(':id') remove(@Param('id') id: string) {
    return this.crud.remove(id);
  }
}
