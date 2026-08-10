import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

/**
 * 双模式鉴权：
 * - 插件端走 X-Api-Key，简单稳定，不用维护 token 刷新
 * - 管理后台走 Authorization: Bearer <JWT>，有登录态和过期时间
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();

    const apiKey = req.headers['x-api-key'];
    const expected = this.config.get<string>('API_KEY');
    if (apiKey && expected && apiKey === expected) {
      req.user = { type: 'extension' };
      return true;
    }

    const auth: string = req.headers['authorization'] || '';
    if (auth.startsWith('Bearer ')) {
      try {
        const payload = await this.jwt.verifyAsync(auth.slice(7), {
          secret: this.config.get<string>('JWT_SECRET'),
        });
        req.user = { type: 'admin', ...payload };
        return true;
      } catch {
        throw new UnauthorizedException('登录已过期，请重新登录');
      }
    }

    throw new UnauthorizedException('缺少有效的 X-Api-Key 或 Bearer Token');
  }
}
