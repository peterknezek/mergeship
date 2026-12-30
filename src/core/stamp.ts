const NUMBER = String.raw`(?:0|[1-9]\d*)`;
const IDENTIFIER = String.raw`(?:${NUMBER}|\d*[a-zA-Z-][\da-zA-Z-]*)`;
const VERSION = new RegExp(
  String.raw`^${NUMBER}\.${NUMBER}\.${NUMBER}(?:-${IDENTIFIER}(?:\.${IDENTIFIER})*)?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$`,
);

/** Whether the text is a full version. Unlike a release, it can be a pre-release. */
export function isVersion(text: string): boolean {
  return VERSION.test(text);
}

interface Field {
  key: string;
  /** Where the space before the key, the key and the value start, and where the value ends. */
  from: number;
  keyAt: number;
  valueAt: number;
  to: number;
}

/**
 * Sets text fields of a JSON object and leaves every other character as it is. A new field goes
 * after the one set before it, and looks like it. `json` must be a valid object.
 */
export function stampJson(
  json: string,
  values: Record<string, string>,
): string {
  let text = json;
  let previous: string | undefined;
  for (const [key, value] of Object.entries(values)) {
    text = setField(text, key, JSON.stringify(value), previous);
    previous = key;
  }
  return text;
}

function setField(
  text: string,
  key: string,
  value: string,
  previous: string | undefined,
): string {
  const fields = topFields(text);
  const present = fields.filter((field) => field.key === key);
  if (present.length > 0)
    return present.reduceRight(
      (text, { valueAt, to }) =>
        text.slice(0, valueAt) + value + text.slice(to),
      text,
    );
  const quoted = JSON.stringify(key);
  const after = fields.findLast((field) => field.key === previous) ?? fields[0];
  if (!after) {
    const start = text.indexOf("{") + 1;
    return `${text.slice(0, start)}${quoted}: ${value}${text.slice(start)}`;
  }
  const { from, keyAt, valueAt, to } = after;
  const space = text.slice(from, keyAt);
  const between = text.slice(keyAt, valueAt).replace(/^"(?:[^"\\]|\\.)*"/, "");
  return `${text.slice(0, to)},${space}${quoted}${between}${value}${text.slice(to)}`;
}

const TOKENS = /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s"{}[\],:]+/g;

/** The fields of the object itself, not those of objects inside it. */
function topFields(text: string): Field[] {
  const fields: Field[] = [];
  let depth = 0;
  let from = 0;
  let current: Field | undefined;
  for (const { 0: token, index } of text.matchAll(TOKENS)) {
    const to = index + token.length;
    if (/[}\]]/.test(token[0] as string)) depth--;
    if (depth === 0 || (depth === 1 && token === ",")) {
      // The object starts or ends, or the next field starts.
      current = undefined;
      from = to;
    } else if (!current) {
      const key = JSON.parse(token);
      current = { key, from, keyAt: index, valueAt: 0, to };
      fields.push(current);
    } else if (depth > 1 || token !== ":") {
      current.valueAt ||= index;
      current.to = to;
    }
    if (/[{[]/.test(token[0] as string)) depth++;
  }
  return fields;
}
