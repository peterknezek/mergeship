import { COMMENTS_PER_PAGE, openGitHub } from "../adapters/github.ts";
import { RequestFailed } from "../adapters/http.ts";
import { ownPreview, previewComment } from "../core/preview.ts";
import { printable } from "../core/text.ts";
import type { Log } from "./log.ts";
import type { Platform } from "./platform.ts";

/**
 * Shows the preview in one comment on the pull request that started the job. It is the only thing
 * that planning writes to GitHub. The job summary has the same text, so no failure matters.
 */
export async function commentPreview(
  text: string,
  { apiUrl, token, repository, ref = "" }: Platform["github"],
  log: Log,
): Promise<void> {
  const number = Number(/^refs\/pull\/(\d+)\//.exec(ref)?.[1]);
  if (!number || token === undefined || repository === undefined) return;
  const github = openGitHub({ url: apiUrl, token, repository });
  const body = previewComment(text);

  try {
    const login = await github.viewer();
    const find = async () => {
      for (let page = 1; ; page++) {
        const comments = await github.comments(number, page);
        const own = ownPreview(comments, login);
        if (own || comments.length < COMMENTS_PER_PAGE) return own;
      }
    };
    const there = await find();
    if (!there) await github.addComment(number, body, find);
    else if (there.body.trim() !== body.trim())
      await github.changeComment(there.id, body);
  } catch (error) {
    if (!(error instanceof RequestFailed)) throw error;
    const reason = printable(error.message);
    if (error.status === 403 || error.status === 404)
      log.info(
        `The preview is only in the job summary, because the token may not write comments. This is expected for a fork. ${reason}`,
      );
    else log.warn(`The preview comment may be missing or old. ${reason}`);
  }
}
