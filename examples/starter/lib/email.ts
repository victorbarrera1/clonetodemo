import { Resend } from 'resend';

const resend = new Resend(process.env.RESEND_API_KEY);

export interface InviteEmail {
  to: string;
  teamName: string;
  invitedBy: string;
  inviteUrl: string;
}

export async function sendInviteEmail(invite: InviteEmail): Promise<string> {
  const { data, error } = await resend.emails.send({
    from: process.env.EMAIL_FROM ?? 'Team <team@acme.example>',
    to: invite.to,
    subject: `${invite.invitedBy} invited you to ${invite.teamName}`,
    html: `<p>${invite.invitedBy} invited you to join <strong>${invite.teamName}</strong>.</p><p><a href="${invite.inviteUrl}">Accept the invitation</a></p>`,
    text: `${invite.invitedBy} invited you to join ${invite.teamName}. Accept: ${invite.inviteUrl}`,
  });
  if (error || !data) throw new Error(error?.message ?? 'Email provider returned no id');
  return data.id;
}
