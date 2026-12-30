/**
 * Puts untrusted text into Markdown, so that it cannot get out of its place. The text looks as its
 * author wrote it: inline formatting, links and mentions work, but HTML and anything that starts a
 * new block do not.
 */

/** One line of text for the inside of a line. */
export function asMarkdown(text: string): string {
  return escapeStart(escapeInline(oneLine(text)));
}

/** Like `asMarkdown`, but the text cannot start a list either. For the text of a list item. */
export function asListItem(text: string): string {
  return asMarkdown(text)
    .replace(/^[-+*](?=\s|$)/, "\\$&")
    .replace(/^(\d+)([.)])(?=\s|$)/, "$1\\$2");
}

/** Several lines, each to be indented by the caller. Lists and fenced code work. */
export function asMarkdownLines(text: string): string[] {
  const lines = text.split(/\r\n?|\n/).map(withoutControls);
  const result: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const end = endOfCode(lines, i);
    if (end === undefined) {
      const [marker = ""] = /^\s*(?:[-+*]|\d{1,9}[.)])\s+/.exec(line) ?? [];
      const text = line.slice(marker.length);
      result.push(
        marker ? `${marker.trim()} ${asListItem(text)}` : asMarkdown(line),
      );
      continue;
    }
    // The fences lose their indentation, because with too much of it they would not count.
    result.push(line.trim(), ...lines.slice(i + 1, end));
    result.push((lines[end] as string).trim());
    i = end;
  }
  return result;
}

/** The index of the closing fence, if a block of code starts at `start` and is closed. */
function endOfCode(lines: string[], start: number): number | undefined {
  const [, fence] = /^\s*(`{3,})[^`]*$/.exec(lines[start] as string) ?? [];
  if (fence === undefined) return undefined;
  const end = lines.findIndex((line, i) => {
    const text = line.trim();
    return i > start && /^`{3,}$/.test(text) && text.length >= fence.length;
  });
  return end === -1 ? undefined : end;
}

function withoutControls(text: string): string {
  return text.replaceAll("\t", " ").replace(/\p{Cc}/gu, "");
}

function oneLine(text: string): string {
  return withoutControls(text.replace(/[\r\n]/g, " ")).trim();
}

/** Goes from left to right, because only that tells which backticks are code. */
function escapeInline(text: string): string {
  let result = "";
  for (let rest = text; rest !== ""; ) {
    const [plain] = /^(?:\\[^`]|[^\\`])*/.exec(rest) as RegExpExecArray;
    result += plain
      .replace(/\\.|</gs, (found) => (found === "<" ? "&lt;" : found))
      // Otherwise `[a]: address` would define a link for the whole document.
      .replaceAll("]:", "]\\:");
    rest = rest.slice(plain.length);

    const [special = ""] = /^(?:\\`|\\|`+)/.exec(rest) ?? [];
    const code = special.startsWith("`") ? codeSpan(rest, special) : undefined;
    // A backtick without a partner could find one in the text that follows.
    result +=
      code ??
      (special.startsWith("\\") ? special : special.replaceAll("`", "\\`"));
    rest = rest.slice((code ?? special).length);
  }
  return result;
}

/** The code at the start of the text, up to the next run of as many backticks. */
function codeSpan(text: string, opening: string): string | undefined {
  for (const { 0: run, index } of text.matchAll(/`+/g)) {
    if (index > 0 && run === opening) return text.slice(0, index + run.length);
  }
  return undefined;
}

/** Escapes what would make a heading, a quote, code or a line out of a whole line. */
function escapeStart(line: string): string {
  return /^(?:#{1,6}(?:\s|$)|>|~~~|(?:-+|=+)$|([-*_])\s*(?:\1\s*){2,}$)/.test(
    line,
  )
    ? `\\${line}`
    : line;
}
