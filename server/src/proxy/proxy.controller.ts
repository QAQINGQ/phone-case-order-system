import { Controller, Get, Query, Res } from '@nestjs/common';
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
  @Public()
  @Get('image-proxy')
  async imageProxy(@Query('url') url: string, @Res() res: Response) {
    if (!url || !/^https:\/\//i.test(url)) {
      return res.status(400).send('仅支持 https 图片地址');
    }
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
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
    } catch {
      res.status(502).send('图片代理失败');
    }
  }
}
