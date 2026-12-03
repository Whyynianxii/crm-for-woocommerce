import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { LoginRequestSchema } from '@crm/shared';
import { Request, Response } from 'express';
import { USER_REPOSITORY, UserRepository } from '../../../application/ports/repositories.port';
import {
  AuthTokenPayload,
  JwtTokenService,
  PasswordHasher,
} from '../../../infrastructure/auth/crypto-services';
import { APP_CONFIG, AppConfig } from '../../../infrastructure/config/app-config';
import { CurrentUser, Public } from '../common/auth.guards';

@ApiTags('Health & Auth')
@Controller('api/v1')
export class AuthAndHealthController {
  private readonly loginAttempts = new Map<string, number[]>();

  constructor(
    @Inject(USER_REPOSITORY) private readonly userRepo: UserRepository,
    @Inject(JwtTokenService) private readonly jwtService: JwtTokenService,
    @Inject(PasswordHasher) private readonly hasher: PasswordHasher,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Get('health')
  health() {
    return {
      status: 'ok',
      storageDriver: this.config.storageDriver,
      queueDriver: this.config.queueDriver,
      wooProvider: this.config.wooProvider,
      llmProvider: this.config.llmProvider,
      timestamp: new Date().toISOString(),
    };
  }

  @Public()
  @Post('auth/login')
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const input = LoginRequestSchema.parse(body);
    const clientIp = req.ip ?? 'unknown';
    this.enforceRateLimit(`${clientIp}:${input.email.toLowerCase()}`);
    const user = await this.userRepo.findByEmail(input.email);
    if (!user || !this.hasher.verify(input.password, user.passwordHash)) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const tokenPayload: AuthTokenPayload = {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
    const token = this.jwtService.sign(tokenPayload);

    res.cookie('crm_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.cookieSecure,
      maxAge: 12 * 60 * 60 * 1000,
      path: '/',
    });

    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    };
  }

  @Post('auth/logout')
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie('crm_token', { path: '/' });
    return { loggedOut: true };
  }

  @Get('auth/me')
  me(@CurrentUser() user: AuthTokenPayload) {
    return { user };
  }

  private enforceRateLimit(key: string): void {
    const now = Date.now();
    for (const [k, timestamps] of this.loginAttempts.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < 60_000);
      if (fresh.length === 0) this.loginAttempts.delete(k);
      else this.loginAttempts.set(k, fresh);
    }
    const recent = this.loginAttempts.get(key) ?? [];
    if (recent.length >= 25) {
      throw new HttpException('Too many login attempts', HttpStatus.TOO_MANY_REQUESTS);
    }
    recent.push(now);
    this.loginAttempts.set(key, recent);
  }
}
