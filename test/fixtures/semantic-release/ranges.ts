/** Names a commit made earlier in the same repository. */
export interface Shas {
  /** The commit at this position in the range. */
  inRange(index: number): string;
  /** The commit the last release was made from. */
  released: string;
}

export interface Range {
  name: string;
  /** null: the project has no release yet. */
  last: string | null;
  /** Oldest first. */
  messages: (string | ((shas: Shas) => string))[];
  /** Only for a deliberate difference: what mergeship must give instead, and why. */
  mergeship?: { expected: string | null; why: string };
}

const LAST = "1.2.3";

const BANG = "`!` marks a breaking change";
const SKIP_BREAKING = "a breaking change cannot be skipped";
const SKIP_BODY = "a skip marker counts only in the header";
const SKIP_PAIR = "revert pairs are removed before skipped commits";
const REVERT_HEADER = "a revert is matched by header when it names no SHA";
const REVERT_NUMBER =
  "the pull request number GitHub adds to a revert is disregarded";
const REVERT_SCOPE = "every commit of type `revert` is a revert";
const REAPPLY =
  "`Reapply` is a revert when its body names the SHA of a revert in the range";
const FOOTER_HYPHEN = "`BREAKING-CHANGE:` is a breaking change footer";
const FOOTER_EXACT =
  "a breaking change footer is uppercase and starts its line";
const FOOTER_CONVENTIONAL = "a non-conventional commit is ignored";
const LOWERCASE = "a type is lowercase";
const SCOPE = "a scope is not empty and has no parentheses";

/** The message `git revert` writes. */
const revertOf = (header: string, index: number) => (shas: Shas) =>
  `Revert "${header}"\n\nThis reverts commit ${shas.inRange(index)}.`;

function range(
  name: string,
  messages: Range["messages"],
  mergeship?: Range["mergeship"],
  last: string | null = LAST,
): Range {
  return { name, last, messages, ...(mergeship && { mergeship }) };
}

const differs = (expected: string | null, why: string) => ({ expected, why });

export const ranges: Range[] = [
  // The guide's section 6, worked examples.
  range("fix and docs", ["fix: a", "docs: b"]),
  range("fix, feat and chore", ["fix: a", "feat: b", "chore: c"]),
  range("feat and fix!", ["feat: a", "fix!: b"], differs("2.0.0", BANG)),
  range("docs and chore", ["docs: a", "chore: b"]),
  range("skipped feat", ["feat: a [skip release]"]),
  range(
    "skipped feat! and fix",
    ["feat!: a [skip release]", "fix: b"],
    differs("2.0.0", SKIP_BREAKING),
  ),
  range(
    "feat and its revert without a SHA",
    ["feat: a", 'Revert "feat: a"'],
    differs(null, REVERT_HEADER),
  ),
  range(
    "feat and its skipped revert without a SHA",
    ["feat: a", 'Revert "feat: a" [skip release]'],
    differs(null, SKIP_PAIR),
  ),
  range("perf", ["perf: a"]),
  range("not conventional", ["update readme"]),
  range("reverted feat and fix", [
    "feat: add glob support",
    revertOf("feat: add glob support", 0),
    "fix: typo in error",
  ]),

  // The guide's section 5, one header at a time.
  range("feat", ["feat: add glob support"]),
  range("fix with scope and number", [
    "fix(parser): handle empty folder (#42)",
  ]),
  range(
    "feat! with scope",
    ["feat(api)!: remove v1 handlers"],
    differs("2.0.0", BANG),
  ),
  range("chore!", ["chore!: drop Node 18"], differs("2.0.0", BANG)),
  range("docs", ["docs: fix typo"]),
  range("skipped fix", ["fix: b [skip release]"]),
  range(
    "skipped feat!",
    ["feat!: drop v1 [skip release]"],
    differs("2.0.0", SKIP_BREAKING),
  ),
  range("merge commit", ["Merge pull request #12 from user/branch"]),
  range("capitalised type", ["Feat: add thing"]),
  range("no space after the colon", ["feat:add thing"]),
  range("no type", ["update stuff"]),
  range("fix with a breaking change footer", [
    "fix: read handlers from the default export\n\nBREAKING CHANGE: named exports are no longer picked up.\nMove handlers to the default export.",
  ]),

  // Types and headers.
  ...["ci", "test", "refactor", "style", "build", "hotfix", "feature"].map(
    (type) => range(type, [`${type}: a`]),
  ),
  range("capitalised fix", ["Fix: a"]),
  range("uppercase FEAT", ["FEAT: a"], differs(null, LOWERCASE)),
  range("uppercase FIX", ["FIX: a"], differs(null, LOWERCASE)),
  range("uppercase PERF", ["PERF: a"]),
  range("space before the colon", ["feat : a"]),
  range("empty scope", ["feat(): a"], differs(null, SCOPE)),
  range("scope with parentheses", ["feat(a(b)): c"], differs(null, SCOPE)),
  range("scope with punctuation", ["fix(@scope/pkg-a, b): c"]),
  range("type only in the second line", ["update stuff\nfeat: a"]),
  range("the word breaking in a subject", ["fix: a breaking change"]),
  range("the highest bump wins in any order", ["feat: a", "fix: b", "docs: c"]),

  // Breaking changes.
  range("feat with a breaking change footer", [
    "feat: a\n\nBREAKING CHANGE: b",
  ]),
  range("chore with a breaking change footer", [
    "chore: a\n\nBREAKING CHANGE: b",
  ]),
  range("feat! with a breaking change footer", [
    "feat!: a\n\nBREAKING CHANGE: b",
  ]),
  range("breaking change footer after a body and before a trailer", [
    "fix: a\n\nSome text.\n\nBREAKING CHANGE: b\n\nCloses #1",
  ]),
  range("breaking change footer with CRLF line ends", [
    "fix: a\r\n\r\nBREAKING CHANGE: b",
  ]),
  range(
    "BREAKING-CHANGE footer",
    ["fix: a\n\nBREAKING-CHANGE: b"],
    differs("2.0.0", FOOTER_HYPHEN),
  ),
  range(
    "lowercase breaking change footer",
    ["fix: a\n\nbreaking change: b"],
    differs("1.2.4", FOOTER_EXACT),
  ),
  range("breaking change without a colon", ["fix: a\n\nBREAKING CHANGE b"]),
  range("breaking change inside a line", [
    "fix: a\n\nThis is a BREAKING CHANGE: b",
  ]),
  range("indented breaking change", ["fix: a\n\n  BREAKING CHANGE: b"]),
  range(
    "breaking change footer on a non-conventional commit",
    ["update stuff\n\nBREAKING CHANGE: b"],
    differs(null, FOOTER_CONVENTIONAL),
  ),
  range(
    "breaking change footer on a merge commit",
    ["Merge pull request #12 from user/branch\n\nBREAKING CHANGE: b"],
    differs(null, FOOTER_CONVENTIONAL),
  ),
  range(
    "breaking change footer on a capitalised type",
    ["Feat: a\n\nBREAKING CHANGE: b"],
    differs(null, FOOTER_CONVENTIONAL),
  ),

  // Reverts of a commit in the range.
  range("feat and its revert", ["feat: a", revertOf("feat: a", 0)]),
  range("feat and its revert with an explanation", [
    "feat: a",
    (shas) => `${revertOf("feat: a", 0)(shas)}\n\nIt broke Windows.`,
  ]),
  range("feat and its revert with commits in between", [
    "feat: a",
    "fix: b",
    "docs: c",
    revertOf("feat: a", 0),
  ]),
  range("feat and its revert by type", [
    "feat: a",
    (shas) => `revert: feat: a\n\nThis reverts commit ${shas.inRange(0)}.`,
  ]),
  range(
    "feat and its revert by type without a SHA",
    ["feat: a", "revert: feat: a"],
    differs(null, REVERT_HEADER),
  ),
  range(
    "feat and its revert by type with scope",
    [
      "feat: a",
      (shas) =>
        `revert(api): feat: a\n\nThis reverts commit ${shas.inRange(0)}.`,
    ],
    differs(null, REVERT_SCOPE),
  ),
  range(
    "feat and its revert from GitHub's button",
    [
      "feat: add glob support (#42)",
      'Revert "feat: add glob support (#42)" (#43)\n\nReverts octo/repo#42',
    ],
    differs(null, REVERT_HEADER),
  ),
  range(
    "feat and its revert with a SHA, squash merged",
    [
      "feat: a (#42)",
      (shas) =>
        `Revert "feat: a (#42)" (#43)\n\nThis reverts commit ${shas.inRange(0)}.`,
    ],
    differs(null, REVERT_NUMBER),
  ),
  range("breaking change and its revert", [
    "feat: a\n\nBREAKING CHANGE: b",
    revertOf("feat: a", 0),
  ]),
  range("one of two equal commits reverted", [
    "feat: a",
    "feat: a",
    revertOf("feat: a", 0),
  ]),
  range("feat, its revert, and the same feat again", [
    "feat: a",
    revertOf("feat: a", 0),
    "feat: a",
  ]),

  // Reverts of a revert.
  range("feat, revert, revert of the revert", [
    "feat: a",
    revertOf("feat: a", 0),
    revertOf('Revert "feat: a"', 1),
  ]),
  range("breaking change, revert, revert of the revert", [
    "feat: a\n\nBREAKING CHANGE: b",
    revertOf("feat: a", 0),
    revertOf('Revert "feat: a"', 1),
  ]),
  range("feat reverted three times", [
    "feat: a",
    revertOf("feat: a", 0),
    revertOf('Revert "feat: a"', 1),
    revertOf('Revert "Revert "feat: a""', 2),
  ]),
  range("feat, revert, revert of the revert, without SHAs", [
    "feat: a",
    'Revert "feat: a"',
    'Revert "Revert "feat: a""',
  ]),
  range(
    "feat, revert, and the Reapply that newer git writes",
    [
      "feat: a",
      revertOf("feat: a", 0),
      (shas) => `Reapply "feat: a"\n\nThis reverts commit ${shas.inRange(1)}.`,
    ],
    differs("1.3.0", REAPPLY),
  ),

  // Reverts of a commit that was already released.
  range("revert of a released commit", [
    (shas) =>
      `Revert "feat: released"\n\nThis reverts commit ${shas.released}.`,
  ]),
  range("revert by type of a released commit", [
    (shas) => `revert: feat: released\n\nThis reverts commit ${shas.released}.`,
  ]),
  range(
    "revert of a released commit without a SHA",
    ['Revert "feat: released"'],
    differs("1.2.4", REVERT_HEADER),
  ),
  range(
    "revert by type of a released commit without a SHA",
    ["revert: feat: released"],
    differs("1.2.4", REVERT_HEADER),
  ),
  range(
    "revert of a released commit from GitHub's button",
    ['Revert "feat: released (#42)" (#43)\n\nReverts octo/repo#42'],
    differs("1.2.4", REVERT_HEADER),
  ),
  range("skipped revert of a released commit", [
    (shas) =>
      `Revert "feat: released" [skip release]\n\nThis reverts commit ${shas.released}.`,
  ]),

  // Squash bodies.
  range("feat with a squash body", ["feat: a (#1)\n\n* fix: b\n\n* docs: c"]),
  range("docs with feat in the squash body", ["docs: a (#1)\n\n* feat: b"]),
  range("fix with feat! in the squash body", ["fix: a (#1)\n\n* feat!: b"]),
  range("fix with a breaking change footer in the squash body", [
    "fix: a (#1)\n\n* feat: b\n\nBREAKING CHANGE: c\n\n* docs: d",
  ]),
  range(
    "fix with a breaking change bullet in the squash body",
    ["fix: a (#1)\n\n* BREAKING CHANGE: b"],
    differs("1.2.4", FOOTER_EXACT),
  ),
  range("fix with a dashed breaking change bullet in the squash body", [
    "fix: a (#1)\n\n- BREAKING CHANGE: b",
  ]),

  // Skip markers.
  range("release skip", ["fix: a [release skip]"]),
  range("skip marker in uppercase", ["fix: a [SKIP RELEASE]"]),
  range("skip marker before the pull request number", [
    "fix: a [skip release] (#1)",
  ]),
  range("skip ci is not a skip marker", ["fix: a [skip ci]"]),
  range("skipped feat and fix", ["feat: a [skip release]", "fix: b"]),
  range(
    "skip marker in the body",
    ["fix: a\n\n[skip release]"],
    differs("1.2.4", SKIP_BODY),
  ),
  range(
    "skip marker in a squash body",
    ["feat: a (#1)\n\n* fix: b [skip release]\n\n* fix: c"],
    differs("1.3.0", SKIP_BODY),
  ),
  range(
    "skipped feat with a breaking change footer",
    ["feat: a [skip release]\n\nBREAKING CHANGE: b"],
    differs("2.0.0", SKIP_BREAKING),
  ),
  range(
    "feat and its skipped revert",
    [
      "feat: a",
      (shas) =>
        `Revert "feat: a" [skip release]\n\nThis reverts commit ${shas.inRange(0)}.`,
    ],
    differs(null, SKIP_PAIR),
  ),
  range("skipped feat and its revert", [
    "feat: a [skip release]",
    revertOf("feat: a [skip release]", 0),
  ]),

  // Versions below 1.0.0, and carrying over.
  range("0.x fix", ["fix: a"], undefined, "0.4.2"),
  range("0.x feat", ["feat: a"], undefined, "0.4.2"),
  range(
    "0.x breaking change",
    ["feat: a\n\nBREAKING CHANGE: b"],
    undefined,
    "0.4.2",
  ),
  range("0.x feat!", ["feat!: a"], differs("1.0.0", BANG), "0.4.2"),
  range("0.0.x fix", ["fix: a"], undefined, "0.0.3"),
  range("0.x docs", ["docs: a"], undefined, "0.4.2"),
  range("patch above 9", ["fix: a"], undefined, "1.2.9"),
  range("minor above 9", ["feat: a"], undefined, "1.9.9"),

  // First releases.
  range("first release: fix", ["fix: a"], undefined, null),
  range("first release: feat", ["chore: start", "feat: a"], undefined, null),
  range(
    "first release: breaking change",
    ["feat: a\n\nBREAKING CHANGE: b"],
    undefined,
    null,
  ),
  range("first release: feat!", ["feat!: a"], differs("1.0.0", BANG), null),
  range("first release: nothing", ["chore: start"], undefined, null),
  range("first release: skipped", ["feat: a [skip release]"], undefined, null),
  range(
    "first release: reverted",
    ["feat: a", revertOf("feat: a", 0)],
    undefined,
    null,
  ),
];
