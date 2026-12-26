import "server-only";

export function logContactError(message: string): void {
  process.stderr.write(`[contact] ${message}\n`);
}
