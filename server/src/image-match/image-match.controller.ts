import { Body, Controller, Delete, Get, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Public } from '../auth/auth.guard';
import { ImageMatchService } from './image-match.service';

@Controller('api/image-match')
export class ImageMatchController {
  constructor(private readonly service: ImageMatchService) {}

  @Get('config')
  config() {
    return this.service.getConfig();
  }

  @Put('config')
  saveConfig(
    @Body()
    body: {
      galleryId?: string;
      galleryName?: string;
      rootPath?: string;
      indexMode?: string;
      maxDistance?: number;
      autoThreshold?: number;
      reviewThreshold?: number;
    },
  ) {
    return this.service.saveConfig(body);
  }

  /** 方案 B：配置本机真实图库路径，由本地后端直接扫描 */
  @Put('local-gallery')
  localGallery(@Body() body: { rootPath?: string; galleryName?: string; autoThreshold?: number; reviewThreshold?: number }) {
    return this.service.configureLocalGallery(body);
  }

  /** 打开 Windows 原生文件夹选择器，返回用户选中的本地图路径。 */
  @Post('pick-local-folder')
  pickLocalFolder(@Body('initialPath') initialPath?: string) {
    return this.service.pickLocalFolder(initialPath);
  }

  /** 上传人工指定的图片，保存至当前图库并直接确认给订单。 */
  @Post('upload-confirm')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024 } }))
  uploadAndConfirm(@Body('orderId') orderId: string, @UploadedFile() file: any) {
    return this.service.uploadAndConfirm(orderId, file);
  }

  /** 启动/继续本地图像索引后台任务 */
  @Post('index/start')
  startIndex() {
    return this.service.startLocalIndex();
  }

  @Get('index/progress')
  indexProgress() {
    return this.service.indexProgress();
  }

  @Post('index/cancel')
  cancelIndex() {
    return this.service.cancelLocalIndex();
  }

  /** 前端上报图库索引（旧浏览器文件夹句柄兼容模式） */
  @Post('ingest')
  ingest(
    @Body('galleryId') galleryId: string,
    @Body('files')
    files: { relPath: string; fileName: string; gray: number[]; size: number; mtimeMs: number }[],
  ) {
    return this.service.ingest(galleryId, files);
  }

  @Get('stats')
  stats() {
    return this.service.stats();
  }

  @Delete('index')
  clearIndex() {
    return this.service.clearIndex();
  }

  /** 本地图预览：只允许读取已配置图库根目录下的相对路径 */
  @Public()
  @Get('local-image')
  async localImage(@Query('relPath') relPath: string, @Res() res: Response) {
    const file = await this.service.resolveLocalImage(relPath);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (file.size) res.setHeader('Content-Length', String(file.size));
    file.stream.pipe(res);
  }

  /** 按图片 URL 匹配 */
  @Post('match-url')
  matchUrl(@Body('url') url: string) {
    return this.service.matchUrl(url);
  }

  /** 按订单匹配并保存结果 */
  @Post('match-order')
  matchOrder(@Body('orderId') orderId: string, @Body('itemId') itemId?: string) {
    return this.service.matchOrder(orderId, String(itemId || '').trim() || undefined);
  }

  /** 当前页订单批量匹配：浏览器只发一次请求，服务端以受控并发完成图片检索。 */
  @Post('match-orders')
  matchOrders(@Body('orderIds') orderIds: string[]) {
    return this.service.matchOrders(orderIds);
  }

  /** 查看订单 Top 候选，供人工二次确认 */
  @Get('candidates/:orderId')
  candidates(@Param('orderId') orderId: string, @Query('itemId') itemId?: string) {
    return this.service.candidates(orderId, String(itemId || '').trim() || undefined);
  }

  /** 人工确认某个候选为正确匹配 */
  @Post('confirm')
  confirm(@Body('orderId') orderId: string, @Body('relPath') relPath: string, @Body('itemId') itemId?: string) {
    return this.service.confirmCandidate(orderId, relPath, String(itemId || '').trim() || undefined);
  }

  /** 人工标记当前候选错误 */
  @Post('reject')
  reject(@Body('orderId') orderId: string) {
    return this.service.rejectMatch(orderId);
  }

  /** 关闭待确认窗口：保留候选，不将它们作为错误样本记录 */
  @Post('dismiss')
  dismiss(@Body('orderId') orderId: string) {
    return this.service.dismissReview(orderId);
  }

  /** 撤回确认：已匹配 → 回到待确认 */
  @Post('undo')
  undo(@Body('orderId') orderId: string, @Body('itemId') itemId?: string) {
    return this.service.undoConfirm(orderId, String(itemId || '').trim() || undefined);
  }
}
