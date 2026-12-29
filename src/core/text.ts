/**
 * Makes untrusted text safe to print inside a line. Without control characters it cannot drive
 * the terminal or start a line of its own. GitHub Actions reads `##[error]` anywhere as a
 * command, so `##[` is split. It also reads `::error::` at the start of a line, so the caller
 * must print something before the text.
 */
export function printable(text: string): string {
  return text.replace(/\p{Cc}/gu, "").replaceAll("##[", "## [");
}
