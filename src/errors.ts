/**
 * Exit codes are part of the public contract. They are documented in docs/CLI.md.
 */
export const ExitCode = {
  OK: 0,
  CHECK_FAILED: 1,
  USAGE: 2,
  UNSUPPORTED: 3,
  PARTIAL: 4,
  IO: 5,
} as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

/** An expected failure with a stable code and a hint the user can act on. */
export class CloneToDemoError extends Error {
  readonly code: string;
  readonly exitCode: ExitCodeValue;
  readonly hint: string | undefined;

  constructor(code: string, message: string, exitCode: ExitCodeValue, hint?: string) {
    super(message);
    this.name = 'CloneToDemoError';
    this.code = code;
    this.exitCode = exitCode;
    this.hint = hint;
  }
}
