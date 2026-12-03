import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { AppException } from '../errors/app-exception';

export abstract class Mailer {
  abstract send(to: string, subject: string, text: string): Promise<void>;
}

export class ConsoleMailer extends Mailer {
  private readonly logger = new Logger('Mailer');

  send(to: string, subject: string, text: string): Promise<void> {
    this.logger.log(`\nTo: ${to}\nSubject: ${subject}\n${text}`);
    return Promise.resolve();
  }
}

export class SmtpMailer extends Mailer {
  private readonly transport: nodemailer.Transporter;

  constructor(private readonly config: ConfigService) {
    super();
    const port = Number(config.get('SMTP_PORT'));
    this.transport = nodemailer.createTransport({
      host: config.get('SMTP_HOST'),
      port,
      secure: port === 465,
      auth: {
        user: config.get('SMTP_USER'),
        pass: config.get('SMTP_PASSWORD'),
      },
    });
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    try {
      await this.transport.sendMail({
        from: this.config.get('SMTP_FROM'),
        to,
        subject,
        text,
      });
    } catch {
      throw new AppException('service_unavailable', 503);
    }
  }
}
