import { Controller, Get, Logger, Query, Res } from '@nestjs/common';
import { Public } from '../auth/auth.guard';
import type { Response } from 'express';

/**
 * 图片代理：后台展示子单图片时，由服务端拉取再转发，
 * 规避电商站点的防盗链（Referer 校验）与相对路径问题。
 * 仅放行 https 且响应确为图片，避免被当作通用 SSRF 出口滥用。
 * 设为公开：<img> 标签无法附带 Bearer，且这属于本地内部工具。
 */
@Controller('api')
export class ProxyController {
  private readonly logger = new Logger(ProxyController.name);

  @Public()
  @Get('image-proxy')
  async imageProxy(@Query('url') url: string, @Res() res: Response) {
    if (!url || !/^https:\/\//i.test(url)) {
      return res.status(400).send('仅支持 https 图片地址');
    }
    try {
      const resp = await fetch(url, {
        headers: {
          // 部分电商 CDN 会拒绝 Node 的默认请求头，模拟普通浏览器图片请求。
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36',
          Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
        redirect: 'follow',
      });
      const ct = resp.headers.get('content-type') || '';
      if (!resp.ok || !ct.startsWith('image/')) {
        return res.status( resp.ok ? 415 : resp.status).send('非图片或拉取失败');
      }
      const buf = Buffer.from(await resp.arrayBuffer());
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch (error: any) {
      this.logger.warn(`图片代理拉取失败：${error?.message || '未知错误'}；${url.slice(0, 180)}`);
      res.status(502).send('图片代理失败');
    }
  }
}
