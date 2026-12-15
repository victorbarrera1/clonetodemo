import { readData } from '../lib/store';
import { InviteForm } from './invite-form';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const data = await readData();
  return (
    <main>
      <h1>{data.team.name}</h1>
      <h2>Members</h2>
      <ul>
        {data.users.map((user) => (
          <li key={user.id}>
            {user.name} &lt;{user.email}&gt; · {user.role}
          </li>
        ))}
      </ul>
      <h2>Invite a teammate</h2>
      <InviteForm />
      <h2>Invitations</h2>
      <ul>
        {data.invitations.map((invitation) => (
          <li key={invitation.id}>
            {invitation.email} · {invitation.status}
          </li>
        ))}
      </ul>
    </main>
  );
}
