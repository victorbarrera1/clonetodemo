import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'owner' | 'member';
}

export interface Invitation {
  id: string;
  email: string;
  invitedBy: string;
  status: 'pending' | 'failed';
  createdAt: string;
}

export interface AppData {
  team: { name: string };
  users: User[];
  invitations: Invitation[];
}

function dataFile(): string {
  const file = process.env.DATA_FILE;
  if (!file) throw new Error('DATA_FILE is not set. See .env.example.');
  return path.resolve(file);
}

const EMPTY: AppData = { team: { name: 'My team' }, users: [], invitations: [] };

export async function readData(): Promise<AppData> {
  try {
    return JSON.parse(await readFile(dataFile(), 'utf8')) as AppData;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return structuredClone(EMPTY);
    throw error;
  }
}

async function writeData(data: AppData): Promise<void> {
  const file = dataFile();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

export async function createInvitation(email: string, invitedBy: string): Promise<Invitation> {
  const data = await readData();
  const invitation: Invitation = {
    id: randomUUID(),
    email,
    invitedBy,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  data.invitations.push(invitation);
  await writeData(data);
  return invitation;
}

export async function markInvitationFailed(id: string): Promise<void> {
  const data = await readData();
  const invitation = data.invitations.find((item) => item.id === id);
  if (invitation) invitation.status = 'failed';
  await writeData(data);
}
