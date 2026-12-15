'use client';

import { useState, type FormEvent } from 'react';

export function InviteForm() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('Sending…');
    const response = await fetch('/api/invitations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    setMessage(response.ok ? `Invitation sent to ${email}` : `Could not send: ${body.error ?? response.status}`);
    if (response.ok) setEmail('');
  }

  return (
    <form onSubmit={onSubmit} style={{ display: 'flex', gap: 8 }}>
      <input
        aria-label="Email address"
        type="email"
        required
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        placeholder="teammate@example.test"
      />
      <button type="submit">Send invitation</button>
      {message ? <output role="status">{message}</output> : null}
    </form>
  );
}
