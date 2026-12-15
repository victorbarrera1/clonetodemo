import { mailer } from './mailer';

export async function invite(to: string) {
  await mailer.emails.send({ from: process.env.RESEND_FROM_ADDRESS ?? '', to, subject: 'Join us', text: 'Hello' });
}
