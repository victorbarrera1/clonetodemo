import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

/** Finds a free TCP port on the loopback interface. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

export interface RunningProcess {
  child: ChildProcess;
  /** Last lines of combined stdout and stderr, for error messages. */
  output(): string;
  exited: Promise<number | null>;
}

const MAX_OUTPUT = 64 * 1024;

/**
 * Starts a command in its own process group so that it and everything it spawns
 * (npm, node, next dev workers) can be stopped together.
 */
export function startProcess(command: string, args: string[], options: { cwd: string; env?: NodeJS.ProcessEnv }): RunningProcess {
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let buffer = '';
  const append = (chunk: Buffer): void => {
    buffer = (buffer + chunk.toString('utf8')).slice(-MAX_OUTPUT);
  };
  child.stdout?.on('data', append);
  child.stderr?.on('data', append);
  const exited = new Promise<number | null>((resolve) => {
    child.on('exit', (code) => resolve(code));
    child.on('error', () => resolve(null));
  });
  return { child, output: () => buffer, exited };
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    if (process.platform === 'win32') child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch {
    // The group is already gone.
  }
}

/** Sends SIGTERM to the whole process group, then SIGKILL if it does not exit in time. */
export async function stopProcess(proc: RunningProcess, graceMs = 10_000): Promise<void> {
  if (proc.child.exitCode !== null || proc.child.signalCode !== null) {
    signalGroup(proc.child, 'SIGKILL');
    return;
  }
  signalGroup(proc.child, 'SIGTERM');
  const timer = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), graceMs).unref());
  const outcome = await Promise.race([proc.exited.then(() => 'exited' as const), timer]);
  // Workers spawned by next dev may outlive the parent; make sure the group is gone.
  signalGroup(proc.child, 'SIGKILL');
  if (outcome === 'timeout') await proc.exited;
}

/** Polls a URL until it answers with an HTTP status below 500, or fails if the process exits first. */
export async function waitForHttp(url: string, proc: RunningProcess, timeoutMs: number): Promise<number> {
  const started = Date.now();
  let exited = false;
  void proc.exited.then(() => {
    exited = true;
  });
  while (Date.now() - started < timeoutMs) {
    if (exited) throw new Error(`the process exited before ${url} answered`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      await response.arrayBuffer();
      if (response.status < 500) return Date.now() - started;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${url} did not answer within ${Math.round(timeoutMs / 1000)} s`);
}

/** Runs a command to completion and returns its exit code, duration and output tail. */
export async function runToCompletion(
  command: string,
  args: string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv },
): Promise<{ code: number | null; ms: number; output: string }> {
  const started = Date.now();
  const proc = startProcess(command, args, options);
  const code = await proc.exited;
  return { code, ms: Date.now() - started, output: proc.output() };
}
