import { bytes } from "./notes.ts";

export interface CommandNotesOptions {
  /** The logins that may be mentioned. */
  authors: string[];
  maxBytes: number;
}

/** Each removal can bring out new markup, so there must be an end. */
const MAX_REMOVALS = 200;

/** Cannot be seen, and an `@` in front of it mentions nobody. */
const ZERO_WIDTH_SPACE = "\u200b";

/** Starts of comments and of what browsers treat as one, and all script tags. */
const HIDDEN = /<!--|<!|<\?|<\/?script(?![\w-])/gi;

const ENCODED_AT = /&#0*64(?!\d);?|&#x0*40(?![\da-f]);?|&commat;/gi;

/** Accepts any login and team, and an encoded character that may start one. */
const MENTION =
  /@(?:([a-z\d](?:[\w-]*[a-z\d-])?(?:\[bot\])?)(\/[\w.-]*[\w-])?|(?=&))/gi;

/** The longest address in which an `@` is looked for. */
const MAX_ADDRESS = 2000;

/**
 * Checks and cleans the notes that a notes command wrote. They are untrusted, because an agent can
 * be misled by the text of a commit. `problem` completes "The notes ...".
 */
export function commandNotes(
  text: string,
  { authors, maxBytes }: CommandNotesOptions,
): { notes: string } | { problem: string } {
  const tooLong = { problem: `are longer than the allowed ${maxBytes} bytes` };
  if (bytes(text) > maxBytes) return tooLong;

  // Control characters go first, because they could hide what the next steps look for.
  const plain = text.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "");
  if (plain.trim() === "") return { problem: "are empty" };
  const shown = withoutHidden(plain);
  if (shown === undefined)
    return { problem: "have too many HTML comments or scripts" };
  if (shown.trim() === "")
    return { problem: "are empty without their HTML comments and scripts" };

  const notes = withoutMentions(shown, authors).trimEnd();
  // Again, because the backticks count towards the limit of GitHub too.
  return bytes(notes) > maxBytes ? tooLong : { notes: `${notes}\n` };
}

/** Undefined if there is no end to it. */
function withoutHidden(text: string): string | undefined {
  let rest = text;
  for (let i = 0; i < MAX_REMOVALS; i++) {
    // Looks at everything again, because a removal can change what is code.
    const isIn = regionsOf(rest);
    const start = rest
      .matchAll(HIDDEN)
      .find(({ index }) => isIn(index) !== "code");
    if (!start) return rest;
    rest = rest.slice(0, start.index) + rest.slice(endOfHidden(rest, start));
  }
  return undefined;
}

function endOfHidden(
  text: string,
  { 0: opening, index }: RegExpExecArray,
): number {
  const after = index + opening.length;
  const next = (end: RegExp, otherwise: number) => {
    const [found] = text.slice(after).matchAll(end);
    return found ? after + found.index + found[0].length : otherwise;
  };
  // Without an end, a browser hides everything that follows.
  // It also ends a comment at `--!>`.
  if (opening === "<!--") return next(/--!?>/g, text.length);
  if (/^<s/i.test(opening))
    return next(/<\/script(?![\w-])[^>]*>/gi, text.length);
  return next(/>/g, after);
}

function withoutMentions(encoded: string, authors: string[]): string {
  const isCode = regionsOf(encoded);
  const text = encoded.replace(ENCODED_AT, (found, index: number) =>
    isCode(index) === "code" ? found : "@",
  );
  const isIn = regionsOf(text);
  const allowed = new Set(authors.map((login) => login.toLowerCase()));

  /** The end of the last mention that was changed. The next one no longer follows a letter. */
  let changedTo = -1;
  return text.replace(
    MENTION,
    (
      mention: string,
      login: string | undefined,
      team: string | undefined,
      index: number,
    ) => {
      const region = isIn(index);
      const before = text[index - 1] ?? "";
      const followsChange = index === changedTo;
      if (region === "code" || (/[a-z\d]/i.test(before) && !followsChange))
        return mention;
      const after = text.slice(index + mention.length);
      if (
        login !== undefined &&
        team === undefined &&
        allowed.has(login.toLowerCase()) &&
        // Escaped or encoded, the login could go on here.
        !/^_*[\\&</]/.test(after)
      )
        return mention;

      changedTo = index + mention.length;
      if (inAddress(text.slice(Math.max(0, index - MAX_ADDRESS), index)))
        return `%40${mention.slice(1)}`;
      // Backticks next to others, or where they are only text, would not make code.
      return region === "unsure" ||
        login === undefined ||
        followsChange ||
        /[\\`]/.test(before) ||
        after.startsWith("`")
        ? `@${ZERO_WIDTH_SPACE}${mention.slice(1)}`
        : `\`${mention}\``;
    },
  );
}

/** Whether the text ends inside an address. */
function inAddress(text: string): boolean {
  const start = text.lastIndexOf("://");
  return start !== -1 && !/[\s<>]/.test(text.slice(start));
}

/**
 * `code` is code for every Markdown parser, and in `text` backticks make code. Everything else is
 * `unsure`. This is not a Markdown parser: where only a real one could tell, it does not guess.
 */
type Region = "code" | "text" | "unsure";

/** Finds the region of an index. The indexes must be asked for in ascending order. */
function regionsOf(text: string): (index: number) => Region {
  const regions: { end: number; region: Region }[] = [];
  const lines = text.split("\n");
  let position = 0;
  const add = (end: number, region: Region) => {
    regions.push({ end, region });
    position = end;
  };

  let paragraph: string[] = [];
  /** Returns the text of the paragraph that is unsure. */
  const endParagraph = (): string => {
    const start = position;
    const content = paragraph.map((line) => `${line}\n`).join("");
    const { spans, clear } = codeSpans(paragraph);
    for (const { from, to } of spans) {
      add(start + from, "text");
      add(start + to, "code");
    }
    add(start + clear, "text");
    add(start + content.length, "unsure");
    paragraph = [];
    return content.slice(clear);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const [, indent = "", marker] =
      /^( *)(`{3,}(?=[^`]*$)|~{3,})/.exec(line) ?? [];
    if (/^[ \t]*$/.test(line)) {
      // Ends everything inline, but not a block of code or one of these elements.
      if (/`{3}|~{3}|<(?:pre|style|textarea)/i.test(endParagraph())) break;
      add(position + line.length + 1, "text");
    } else if (marker !== undefined) {
      // With four spaces, it could belong to the paragraph.
      const separate = indent.length < 4 || paragraph.length === 0;
      const end = endOfFence(lines, { start: i, indent, marker });
      if (endParagraph() !== "" || !separate || end === undefined) break;
      add(position + lines.slice(i, end + 1).join("\n").length + 1, "code");
      i = end;
    } else paragraph.push(line);
  }
  endParagraph();
  add(Number.POSITIVE_INFINITY, "unsure");

  const remaining = regions.values();
  let current = remaining.next().value;
  return (index) => {
    while (current && current.end <= index) current = remaining.next().value;
    return current?.region ?? "unsure";
  };
}

/** The last line of a block of code, unless a list or a quote could end the block earlier. */
function endOfFence(
  lines: string[],
  { start, indent, marker }: { start: number; indent: string; marker: string },
): number | undefined {
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] as string;
    if (!line.startsWith(indent) && !/^[ \t]*$/.test(line)) return undefined;
    const [, spaces = "", closing] =
      /^([ \t]*)(`{3,}|~{3,})[ \t]*$/.exec(line) ?? [];
    if (closing?.startsWith(marker))
      return spaces === indent || (indent === "" && /^ {0,3}$/.test(spaces))
        ? i
        : undefined;
  }
  return undefined;
}

/**
 * The code between backticks in a paragraph. Each must be on one line and every backtick must have
 * a partner, so that it does not matter which lines are blocks of their own. `clear` is how much
 * of the paragraph, counted with its line breaks, is like that.
 */
function codeSpans(lines: string[]): {
  spans: { from: number; to: number }[];
  clear: number;
} {
  const spans: { from: number; to: number }[] = [];
  let start = 0;
  for (const line of lines) {
    let at = 0;
    while (at < line.length) {
      // HTML goes before code, and an escaped backtick makes none.
      const plain = /(?:(?!~~~|<[a-z/!?]|\\`)[^`])*/iy;
      plain.lastIndex = at;
      at += (plain.exec(line) as RegExpExecArray)[0].length;
      if (at === line.length) break;

      const runs = line.slice(at).matchAll(/`+/g);
      const opening = runs.next().value;
      const closing = runs.find(([run]) => run === opening?.[0]);
      const end = closing && at + closing.index + closing[0].length;
      // In a table, a cell ends at the next line even inside code.
      if (
        opening?.index !== 0 ||
        end === undefined ||
        line.slice(at, end).includes("|")
      )
        return { spans, clear: start + at };
      spans.push({ from: start + at, to: start + end });
      at = end;
    }
    start += line.length + 1;
  }
  return { spans, clear: start };
}
