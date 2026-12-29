import type { ParsedCommit, RawCommit } from "./schema.ts";

const HEADER =
  /^(?<type>[a-z]+)(?:\((?<scope>[^()\r\n]+)\))?(?<bang>!)?: (?<subject>[^\n]+)$/;

/** Never throws: a message that does not match is a non-conventional commit. */
export function parse({ sha, message }: RawCommit): ParsedCommit {
  const header = message.replace(/\r?\n[\s\S]*$/, "");
  const groups = HEADER.exec(header)?.groups;
  if (!groups) {
    return {
      sha,
      header,
      conventional: false,
      subject: header,
      breaking: false,
    };
  }
  return {
    sha,
    header,
    conventional: true,
    type: groups.type as string,
    ...(groups.scope !== undefined && { scope: groups.scope }),
    subject: groups.subject as string,
    breaking: groups.bang !== undefined,
  };
}
