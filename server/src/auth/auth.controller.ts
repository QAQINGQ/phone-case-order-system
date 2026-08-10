import { Body, Controller, Get, Post, Req, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Public } from './auth.guard';

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Post('login')
  async login(@Body() body: { username?: string; password?: string }) {
    const user = this.config.get<string>('ADMIN_USER');
    const pass = this.config.get<string>('ADMIN_PASSWORD');
    if (body?.username !== user || body?.password !== pass) {
      throw new UnauthorizedException('账号或密码不正确');
    }
    const token = await this.jwt.signAsync(
      { sub: user, role: 'admin' },
      { secret: this.config.get<string>('JWT_SECRET'), expiresIn: '12h' },
    );
    return { token, username: user, expiresIn: 12 * 3600 };
  }

  @Get('me')
  me(@Req() req: any) {
    return { user: req.user };
  }
}
