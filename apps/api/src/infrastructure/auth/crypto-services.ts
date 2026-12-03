import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { UserRole } from '@crm/shared';
import { UnsubscribeTokenPort } from '../../application/use-cases/comms/automation-engine.use-case';

export interface AuthTokenPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
}

export class PasswordHasher {
  hash(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
  }

  verify(password: string, storedHash: string): boolean {
    const [salt, keyHex] = storedHash.split(':');
    if (!salt || !keyHex) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  }
}

export class JwtTokenService {
  constructor(private readonly secret: string) {}

  sign(payload: AuthTokenPayload): string {
    return jwt.sign(payload, this.secret, { algorithm: 'HS256', expiresIn: '12h' });
  }

  verify(token: string): AuthTokenPayload | null {
    try {
      const decoded = jwt.verify(token, this.secret, { algorithms: ['HS256'] }) as AuthTokenPayload;
      if (!decoded?.sub || !decoded?.role) return null;
      return decoded;
    } catch {
      return null;
    }
  }
}

export class HmacUnsubscribeTokenService implements UnsubscribeTokenPort {
  constructor(private readonly secret: string) {}

  sign(customerId: string): string {
    const sig = crypto
      .createHmac('sha256', this.secret)
      .update(`unsub:${customerId}`)
      .digest('base64url');
    const encodedId = Buffer.from(customerId, 'utf8').toString('base64url');
    return `${encodedId}.${sig}`;
  }

  verify(token: string): string | null {
    const [encodedId, sig] = token.split('.');
    if (!encodedId || !sig) return null;
    try {
      const customerId = Buffer.from(encodedId, 'base64url').toString('utf8');
      const expected = crypto
        .createHmac('sha256', this.secret)
        .update(`unsub:${customerId}`)
        .digest('base64url');
      const a = Buffer.from(sig, 'utf8');
      const b = Buffer.from(expected, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
      return customerId;
    } catch {
      return null;
    }
  }
}
