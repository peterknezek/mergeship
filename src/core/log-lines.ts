import { printable } from "./text.ts";

/** More than this is not kept in memory for one line. */
const MAX_LENGTH = 65_536;

/** A command that prints without end must not fill the disk. */
const MAX_SHOWN = 10_000_000;

/** What colors text, moves the cursor or makes a link in a terminal. */
const TERMINAL_CODES =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: these codes start with one
  /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?)/g;

export interface TextOutput {
  write(text: string): void;
  /** No more text follows. */
  end(): void;
}

/**
 * Splits the output of another program into lines that are safe to print after a label. They come
 * in groups, because printing each one by itself would be slow. A token is never
 * split over two lines, because then it would not be masked.
 */
export function logLines(show: (lines: string[]) => void): TextOutput {
  let rest = "";
  let skipping = false;
  let shown = 0;

  const showLines = (lines: string[]) => {
    const texts = lines
      .map((line) => printable(line.replace(TERMINAL_CODES, "")))
      .filter((text) => text !== "");
    if (texts.length === 0 || shown >= MAX_SHOWN) return;
    show(texts);
    shown += texts.join("\n").length + 1;
    if (shown >= MAX_SHOWN) show(["(the rest is left out)"]);
  };

  return {
    write(text) {
      let added = text;
      if (skipping) {
        const end = added.search(/\s/);
        if (end === -1) return;
        skipping = false;
        added = added.slice(end).trimStart();
      }
      const lines = (rest + added).split(/[\r\n]+/);
      rest = lines.pop() ?? "";
      showLines(lines);
      if (rest.length <= MAX_LENGTH) return;

      const cut = /\s\S*$/.exec(rest)?.index;
      if (cut === undefined) {
        show(["(a very long word is left out)"]);
        rest = "";
        skipping = true;
      } else {
        showLines([rest.slice(0, cut)]);
        rest = rest.slice(cut + 1);
      }
    },
    end() {
      showLines([rest]);
      rest = "";
    },
  };
}
