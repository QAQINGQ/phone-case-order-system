import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';

import { resolveMongoUri } from './common/mongo-uri';
import { Order, OrderSchema } from './orders/schemas/order.schema';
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
} from './master/master.schemas';
import { OrdersController } from './orders/orders.controller';
import { OrdersService } from './orders/orders.service';
import { SourcesController } from './sources/sources.controller';
import {
  SalesSitesController,
  FactoriesController,
  CourierRulesController,
  EncodeRulesController,
} from './master/master.controllers';
import { AuthController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { ProxyModule } from './proxy/proxy.module';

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
      { name: Source.name, schema: SourceSchema },
      { name: SalesSite.name, schema: SalesSiteSchema },
      { name: Factory.name, schema: FactorySchema },
      { name: CourierRule.name, schema: CourierRuleSchema },
      { name: EncodeRule.name, schema: EncodeRuleSchema },
    ]),
    ProxyModule,
  ],
  controllers: [
    OrdersController,
    SourcesController,
    AuthController,
    SalesSitesController,
    FactoriesController,
    CourierRulesController,
    EncodeRulesController,
  ],
  providers: [
    OrdersService,
    ConfigService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
