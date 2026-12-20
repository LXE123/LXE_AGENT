import { githubApi, type RunCommand } from "./github-api";
import type { ReleaseCandidate } from "./release-candidate";

type ReleaseIdentity = Pick<ReleaseCandidate, "version" | "notes" | "source_commit">;
interface TagRef { object: { type: string; sha: string } }
interface GitHubRelease { tag_name: string; html_url: string; draft: boolean; prerelease: boolean }

/** Record an already published COS candidate. Never upload assets or move an existing tag. */
export function publishGitHubRelease(root: string, candidate: ReleaseIdentity, run?: RunCommand): string {
  const api = githubApi(root, run), tag = `v${candidate.version}`;

  function tagCommit(): string | undefined {
    const ref = api<TagRef>("GET", `git/ref/tags/${tag}`, undefined, true);
    if (!ref) return undefined;
    if (ref.object.type === "commit") return ref.object.sha;
    // Annotated tags point to a tag object; resolve the commit rather than comparing that object's SHA.
    if (ref.object.type === "tag") {
      return api<{ sha: string }>("GET", `commits/${encodeURIComponent(`refs/tags/${tag}`)}`).sha;
    }
    throw new Error(`GitHub tag ${tag} points to unsupported object type ${ref.object.type}`);
  }

  function assertCommit(commit: string | undefined): void {
    if (commit !== candidate.source_commit) {
      throw new Error(`GitHub tag ${tag} points to ${commit ?? "a missing commit"}; built source is ${candidate.source_commit}. The tag was not moved.`);
    }
  }
  const existingCommit = tagCommit();
  if (existingCommit !== undefined) assertCommit(existingCommit);
  const existing = api<GitHubRelease>("GET", `releases/tags/${tag}`, undefined, true);
  if (existing) {
    assertCommit(existingCommit);
    if (existing.draft || existing.prerelease || existing.tag_name !== tag) {
      throw new Error(`Existing GitHub Release ${tag} is not a published stable release (draft=${existing.draft}, prerelease=${existing.prerelease}); review it manually.`);
    }
    return existing.html_url;
  }
  const release = api<GitHubRelease>("POST", "releases", {
    tag_name: tag, target_commitish: candidate.source_commit, name: tag, body: candidate.notes,
    draft: false, prerelease: false,
  });
  // Re-read the actual tag: target_commitish is ignored by GitHub when a tag already exists.
  assertCommit(tagCommit());
  return release.html_url;
}
