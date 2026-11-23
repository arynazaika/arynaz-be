import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConsoleMailer, Mailer, SmtpMailer } from './mailer';

@Global()
@Module({
  providers: [
    {
      provide: Mailer,
      inject: [ConfigService],
      useFactory: (config: ConfigService): Mailer => {
        if (config.get('SMTP_HOST')) return new SmtpMailer(config);

        if (config.get('NODE_ENV') === 'production') {
          throw new Error('SMTP_HOST is required in production');
        }
        new Logger('Mailer').warn(
          'SMTP_HOST is not set, using ConsoleMailer. Emails will be logged to the console instead of being sent.',
        );
        return new ConsoleMailer();
      },
    },
  ],
  exports: [Mailer],
})
export class MailerModule {}
