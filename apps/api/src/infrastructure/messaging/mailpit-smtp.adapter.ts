import nodemailer, { Transporter } from 'nodemailer';
import {
  NotificationMessage,
  NotificationResult,
  NotificationSender,
} from '../../application/ports/messaging.port';

export class MailpitSmtpSender implements NotificationSender {
  readonly channel = 'email' as const;
  private readonly transporter: Transporter;

  constructor(
    host: string,
    port: number,
    private readonly fromAddress: string,
  ) {
    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure: false,
    });
  }

  async send(message: NotificationMessage): Promise<NotificationResult> {
    const info = await this.transporter.sendMail({
      from: this.fromAddress,
      to: message.to,
      subject: message.subject,
      html: message.html,
      headers: message.headers,
    });
    return { providerMessageId: info.messageId ?? `smtp-${Date.now()}` };
  }
}

export class InMemoryNotificationSender implements NotificationSender {
  readonly channel = 'email' as const;
  public readonly sent: NotificationMessage[] = [];

  async send(message: NotificationMessage): Promise<NotificationResult> {
    this.sent.push(message);
    return { providerMessageId: `mem-msg-${this.sent.length}` };
  }
}
