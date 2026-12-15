import { Resend as ResendClient } from 'resend';

export const mailer: ResendClient = new ResendClient(process.env.MAILER_KEY);
