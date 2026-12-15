import { Resend } from 'resend';

export const resend = new Resend(process.env.RESEND_API_KEY);

export async function sendWelcome(to: string) {
  return resend.emails.send({ from: process.env.EMAIL_FROM ?? '', to, subject: 'Welcome', text: 'Hi' });
}

export async function sendDigest(recipients: string[]) {
  return resend.batch.send(recipients.map((to) => ({ from: process.env.EMAIL_FROM ?? '', to, subject: 'Digest', text: 'News' })));
}
