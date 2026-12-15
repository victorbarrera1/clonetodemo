import { NextResponse } from 'next/server';
import { createInvitation, markInvitationFailed, readData } from '../../../lib/store';
import { sendInviteEmail } from '../../../lib/email';

export const runtime = 'nodejs';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET() {
  const data = await readData();
  return NextResponse.json({ invitations: data.invitations });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { email?: unknown } | null;
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!EMAIL_PATTERN.test(email)) {
    return NextResponse.json({ error: 'A valid email address is required' }, { status: 400 });
  }

  const data = await readData();
  const owner = data.users.find((user) => user.role === 'owner');
  const invitedBy = owner?.name ?? 'A teammate';
  const invitation = await createInvitation(email, invitedBy);

  try {
    const appUrl = process.env.APP_URL ?? 'http://localhost:3000';
    const messageId = await sendInviteEmail({
      to: email,
      teamName: data.team.name,
      invitedBy,
      inviteUrl: `${appUrl}/invite/${invitation.id}`,
    });
    return NextResponse.json({ invitation, messageId });
  } catch (error) {
    await markInvitationFailed(invitation.id);
    const reason = error instanceof Error ? error.message : 'unknown error';
    return NextResponse.json({ error: `Email delivery failed: ${reason}` }, { status: 502 });
  }
}
