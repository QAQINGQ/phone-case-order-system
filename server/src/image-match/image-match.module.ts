import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ImageConfig, ImageConfigSchema, ImageIndex, ImageIndexSchema } from './image-match.schemas';
import { ImageMatchController } from './image-match.controller';
import { ImageMatchService } from './image-match.service';
import { EmbeddingService } from './embedding.service';
import { Order, OrderSchema } from '../orders/schemas/order.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ImageIndex.name, schema: ImageIndexSchema },
      { name: ImageConfig.name, schema: ImageConfigSchema },
      { name: Order.name, schema: OrderSchema },
    ]),
  ],
  controllers: [ImageMatchController],
  providers: [ImageMatchService, EmbeddingService],
})
export class ImageMatchModule {}
