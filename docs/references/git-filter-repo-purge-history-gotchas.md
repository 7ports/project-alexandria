---
id: git-filter-repo-purge-history-gotchas
type: reference
title: "git filter-repo: purging personal data from a public repo's history (gotchas)"
summary: "Rewriting history to remove leaked names, paths or secrets with git filter-repo: install it with pip and run it as `python -m git_filter_repo`, keep in mind that plain-text rules run before regex rules, rewrite only branches, push with per-ref leases, move local branches and worktrees with the commit-map, and ask GitHub Support to purge PR refs and cached views."
tags:
  - git
  - git-filter-repo
  - security
  - privacy
  - github
  - windows
status: verified
source_urls:
  - "https://github.com/newren/git-filter-repo"
  - "https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository"
embedding_version: 1
---

# git filter-repo: purging personal data from a public repo's history

## Quick Reference

```bash
python -m pip install --user git-filter-repo
git clone --mirror https://github.com/<owner>/<repo>.git purge.git   # work on a fresh mirror, never your working clone
git ls-remote --heads origin > heads-before.txt                       # for the leases below
cd purge.git
python -m git_filter_repo --refs main <other-branches...> \
  --invert-paths --path <file-to-delete-everywhere> \
  --replace-text ../rules.txt --replace-message ../rules.txt \
  --mailmap ../mailmap.txt
# verify (see below), then push each branch with a lease on its recorded SHA:
git push --force-with-lease=refs/heads/main:<old-sha> ... https://github.com/<owner>/<repo>.git main <branches...>
```

## Gotchas

- **On Windows, `git filter-repo` is "not a git command" after a pip install.** pip puts the script in the user Scripts folder, which isn't on PATH. Run `python -m git_filter_repo` instead (same flags).
- **Plain-text rules run before regex rules, whatever their order in the file.** If a regex rule produces text that a plain-text rule was meant to fix, that plain-text rule never fires. Write follow-up rules as `regex:` too, or run a second pass (`--force`).
- **`\b` doesn't stop at `_`.** `regex:\bsecretname\b` misses `SECRETNAME_URL` and `X_SECRETNAME`. Add explicit prefix/suffix rules, or a final unanchored `regex:(?i)secretname==>...`.
- **Rewrite branches only (`--refs main <branch>...`).** A mirror also contains `refs/pull/*` (GitHub rejects pushes to those) and tool-owned refs, such as a database some tools store in a custom ref. Rewriting a tool-owned ref can corrupt the tool.
- **Paths you delete can leave empty commits**, and filter-repo prunes them, so the commit count drops. That's expected.
- **Rule matches are also applied to generated JSON or text artifacts in history.** A whole-section regex anchored on markdown newlines won't match inside a JSON string (`\n` is escaped there), so add a short rule for the heading text as well.

## Verify before pushing

1. **The tree is unchanged.** If you already scrubbed the current files, `git rev-parse main^{tree}` in the mirror must equal the live `origin/main^{tree}`. If it doesn't, a rule changed something you didn't intend.
2. **History is clean.** Run `git grep -I -i -l -E '<terms>' $(git rev-list --branches)`, and check `git log --branches --format=%B` for commit messages. Scan with `--branches`, not `--all`, or the untouched PR refs drown the result.
3. **Authors.** `git log --branches --format='%an <%ae>' | sort | uniq -c` should show only the identities you expect.

## After pushing

- **Move every local copy onto the new history immediately.** Use `git fetch --prune` then `git reset --keep origin/main`, which keeps uncommitted edits. Any process that later pushes from an old-history clone, such as an auto-sync, can bring the old commits back.
- **Remap stale local branches and worktrees with the commit-map.** filter-repo writes `.git/filter-repo/commit-map` (old SHA, new SHA), and it stays correct across `--force` passes. Use `git branch -f <b> <new>`, or for a checked-out worktree, `git -C <worktree> reset --keep <new>`. Then check that no ref still reaches the old tip with `git merge-base --is-ancestor <old-tip> <ref>`.
- **Old commits stay reachable on GitHub** by SHA and through `refs/pull/N/head` until GitHub Support purges them. File a "remove data from a repository" request. Forks and existing clones keep their copies regardless.
- **The force-pushed tip may not trigger CI.** If the newest commit is a bot commit tagged `[skip ci]`, nothing runs. Re-run the deploy manually if the site needs rebuilding.
- **Keep a local `git bundle create <file> --all` backup** made before the rewrite. It contains the data you purged, so keep it local and delete it once you're satisfied.
- **Set a noreply identity for future commits.** Use `git config --local user.email <id>+<login>@users.noreply.github.com`. Tools that take their actor from `git user.name`/`user.email` (some issue trackers do) pick it up too.
