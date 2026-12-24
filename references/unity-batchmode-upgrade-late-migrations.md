---
id: unity-batchmode-upgrade-late-migrations
type: reference
title: "Unity: upgrading a project in batch mode misses late asset migrations"
summary: "After a -batchmode -quit upgrade, URP pipeline assets stay on the old version until an Editor runs for some frames; add a settle launch that ticks, saves and exits."
tags:
  - unity
  - batchmode
  - upgrade
  - urp
  - git-worktree
embedding_version: 1
---

# Unity: upgrading a project in batch mode misses late asset migrations

Seen going from 6000.4 to 6000.7 with URP on macOS.

**Symptom:** the project is upgraded with `Unity -batchmode -quit -accept-apiupdate -projectPath <p>` and committed. The next Editor launch then changes more files: the URP pipeline assets (`k_AssetVersion` 13 -> 15) and `UniversalRenderPipelineGlobalSettings.asset`.

**Likely cause:** those migrations are only applied and saved once the Editor has run for a while, and `-quit` exits before that. A second `-batchmode -quit` launch did not save them either.

**Fix:** add a launch *without* `-quit`, using `-executeMethod` on a temporary Editor script that:

1. loads every `t:RenderPipelineAsset`,
2. waits about 50 `EditorApplication.update` ticks, restarting the count while `isCompiling` or `isUpdating`,
3. calls `AssetDatabase.SaveAssets()`, then `EditorApplication.Exit(0)`.

Remove the script and its `.meta` before committing. Afterwards, another launch left the git tree clean.

## Related gotchas

- **Checkout folder name leaks into files.** With the VS Code integration, Unity writes `<folder>.slnx` to `.vscode/settings.json`. When upgrading in a git worktree, give its folder the same name as the original project folder.
- **Force a real compile check.** Rename `Library/ScriptAssemblies` and `Library/Bee` before the checking launch, so it can't pass on cached output. Then check the exit code, `error CS` lines, and that new DLLs exist.
- **Use `GIT_OPTIONAL_LOCKS=0` for read-only scans.** A plain `git status` can rewrite the index.
