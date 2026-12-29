/**
 * Makes untrusted text safe to print inside a line. Without control characters it cannot drive
 * the terminal or start a line of its own. GitHub Actions reads `##[error]` anywhere as a
 * command, so `##[` is split. It also reads `::error::` at the start of a line, so the caller
 * must print something before the text.
 */
export function printable(text: string): string {
  return text.replace(/\p{Cc}/gu, "").replaceAll("##[", "## [");
}

/** The message of an error, as one line that is safe to print. */
export function reason(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return printable(text.trim().replace(/\s+/g, " "));
}

/** An address that is safe to show. The part before the host can hold a password. */
export function withoutLogin(address: string): string {
  return address.replace(/^([^/]*\/\/)[^/]*@/, "$1");
}
