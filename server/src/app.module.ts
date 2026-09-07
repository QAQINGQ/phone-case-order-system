import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';

import { resolveMongoUri } from './common/mongo-uri';
import { Order, OrderSchema } from './orders/schemas/order.schema';
import { ProductSkuEncodingRule, ProductSkuEncodingRuleSchema } from './orders/schemas/product-sku-encoding-rule.schema';
import { Source, SourceSchema } from './sources/source.schema';
import {
  SalesSite,
  SalesSiteSchema,
  Factory,
  FactorySchema,
  CourierRule,
  CourierRuleSchema,
  EncodeRule,
  EncodeRuleSchema,
  Material,
  MaterialSchema,
  FactoryProductSpec,
  FactoryProductSpecSchema,
  ShippingTemplateRule,
  ShippingTemplateRuleSchema,
} from './master/master.schemas';
import { OrdersController } from './orders/orders.controller';
import { ProductSkuEncodingRulesController } from './orders/product-sku-encoding-rules.controller';
import { OrdersService } from './orders/orders.service';
import { SourcesController } from './sources/sources.controller';
import {
  SalesSitesController,
  FactoriesController,
  CourierRulesController,
  EncodeRulesController,
  MaterialsController,
  FactoryProductSpecsController,
  ShippingTemplateRulesController,
} from './master/master.controllers';
import { AuthController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { ProxyModule } from './proxy/proxy.module';
import { MasterDataImportController } from './master/master-import.controller';
import { ImageMatchModule } from './image-match/image-match.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 600 }]),
    JwtModule.register({ global: true }),
    MongooseModule.forRootAsync({
      useFactory: async () => ({ uri: await resolveMongoUri() }),
    }),
    MongooseModule.forFeature([
      { name: Order.name, schema: OrderSchema },
      { name: ProductSkuEncodingRule.name, schema: ProductSkuEncodingRuleSchema },
      { name: Source.name, schema: SourceSchema },
      { name: SalesSite.name, schema: SalesSiteSchema },
      { name: Factory.name, schema: FactorySchema },
      { name: CourierRule.name, schema: CourierRuleSchema },
      { name: EncodeRule.name, schema: EncodeRuleSchema },
      { name: Material.name, schema: MaterialSchema },
      { name: FactoryProductSpec.name, schema: FactoryProductSpecSchema },
      { name: ShippingTemplateRule.name, schema: ShippingTemplateRuleSchema },
    ]),
    ProxyModule,
    ImageMatchModule,
  ],
  controllers: [
    OrdersController,
    ProductSkuEncodingRulesController,
    SourcesController,
    AuthController,
    SalesSitesController,
    FactoriesController,
    CourierRulesController,
    EncodeRulesController,
    MaterialsController,
    FactoryProductSpecsController,
    ShippingTemplateRulesController,
    MasterDataImportController,
  ],
  providers: [
    OrdersService,
    ConfigService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
