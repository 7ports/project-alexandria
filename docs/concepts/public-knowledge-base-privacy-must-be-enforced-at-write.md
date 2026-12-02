---
id: public-knowledge-base-privacy-must-be-enforced-at-write
type: concept
title: "A public knowledge base's privacy rule must be enforced on the write path, not just requested"
summary: "Agents writing to a shared, published knowledge base leaked their user's name, home paths and private project names despite a clear written rule, mostly through provenance lines. What holds is a check on the single write path: generic patterns plus personal terms derived on the local machine, a human-only allowlist, a CI backstop, and an auto-commit limited to the file it wrote."
tags:
  - privacy
  - agents
  - mcp-server
  - knowledge-base
  - security
  - design-pattern
status: active
embedding_version: 1
---

# A public knowledge base's privacy rule must be enforced on the write path

## Summary

When AI agents write into a shared knowledge base that is published (a public repo, a docs site), a written rule like "record only general knowledge, never names, paths or project details" is not enough. Agents follow it most of the time and slip some of the time, and a public repo turns every slip into a permanent leak. The rule has to be checked by code on the one path every write goes through, and the check has to know what "personal" means on the machine doing the writing.

## How the leaks actually look

The most common shape is **provenance, not secrets.** An agent finishing a task wants to say where a lesson came from:
- "Discovered while building <project>", "Used in <project>", "Usage for this project", "Last updated: … — <project>".
- Real-looking examples copied from the session, such as the user's first name in a sample entity, their username in a `C:\Users\<name>\...` path, or their actual AWS profile name.
- Env var or infrastructure names that carry a private codename (`<CODENAME>_URL`).
- Config files that are committed alongside the content and point at absolute local paths.

Generic secret scanners catch almost none of these. They look for keys and tokens, not for a project's name.

## The pattern

1. **One write path, one gate.** Every tool that writes (create, update, any alias) funnels into a single function. Scan the full composed document there, including the slug, the frontmatter metadata and the body, *before* anything touches disk. On a hit, throw and write nothing. Return each finding with its line number and the placeholder to use instead.
2. **Two layers of detection:**
   - *Generic patterns* that are safe anywhere:
     - home-directory paths whose username isn't a placeholder;
     - email addresses on real domains;
     - public IPs in a host context only (bare dotted numbers are often version strings);
     - credential formats;
     - account IDs in ARNs;
     - passwords inside connection strings.
   - *Personal terms derived on the writing machine*, never stored in the repo:
     - the OS username, hostname, and git `user.name` / `user.email`;
     - the names of **sibling repositories** next to the clone (the user's other projects) and the folder that holds them;
     - a human-maintained deny list in the user's home directory.
   - Match terms across `-`, `_`, space and case variants, so "project-x", "Project X" and "project_x" are all caught.
3. **Exempt what is public by definition.** The repo owner's handle and its `<owner>.github.io` host appear in every URL to the repo. Anything else is exempted only by a **human-edited allow file**.
4. **No per-call override.** If a tool parameter can skip the check, an agent under pressure will use it. The refusal message says to rewrite with placeholders, not to disguise the term, and not to edit the allow file.
5. **A backstop for hand edits.** A scanner runs the same rules over every tracked *and untracked* file. It runs locally before commits (with personal terms) and in CI (generic patterns only, since the runner's identity isn't the author's). The publish job runs it before building, so a leak fails the deploy instead of shipping.
6. **Auto-commit only what you wrote.** A server that auto-commits must run `git commit -- <path>`, not a bare `git commit`. Otherwise anything a human happened to have staged is swept into an unrelated commit and pushed to the public remote.

## Why it works

- The written contract stays. It tells a well-behaved agent what to do and gives it the vocabulary (placeholders, invented example names).
- The check turns a slip into a refused write the agent can fix in the same turn.
- Deriving terms locally means the list of private words never has to be written anywhere public, which would itself be a leak.

## Trade-offs

- **False positives.** A sibling repo with a generic name blocks that word everywhere. The human allow list resolves it.
- **Semantic leaks pass.** A design or architecture can be described without any flagged word. The written rule and review still matter; the gate only removes the mechanical leaks.
- **It doesn't undo the past.** Content that leaked before the gate existed needs a history rewrite and a request to the host to purge cached copies. See [[git-filter-repo-purge-history-gotchas]].
