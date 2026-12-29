import { printable } from "./text.ts";

/** What npm allows, including the uppercase letters of old packages. */
const NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/i;

/** Reads the parsed content of a package.json that is to be published. */
export function readPackage(
  content: unknown,
): { name: string } | { problem: string } {
  const { name, private: isPrivate } = Object(content);
  if (typeof name !== "string" || name === "")
    return { problem: "has no `name`" };
  if (!NAME.test(name))
    return {
      problem: `has the name "${printable(name)}", which is not a valid package name`,
    };
  if (isPrivate === true) return { problem: "is marked `private: true`" };
  return { name };
}
