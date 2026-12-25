---
id: unity-batchmode-upgrade-late-migrations
type: reference
title: "Unity: upgrading and checking projects unattended in batch mode"
summary: "Gotchas for unattended Unity upgrades: late URP asset migrations, executeMethod callbacks lost on domain reload, transient compile errors, packages that install extras in batch mode, helper-script name clashes."
tags:
  - unity
  - batchmode
  - upgrade
  - urp
  - git-worktree
  - automation
embedding_version: 1
---

# Unity: upgrading and checking projects unattended in batch mode

Seen going from 6000.2 and 6000.4 to 6000.7 with URP on macOS.

## Late asset migrations

**Symptom:** the project is upgraded with `Unity -batchmode -quit -accept-apiupdate -projectPath <p>` and committed. The next Editor launch then changes more files: the URP pipeline assets (`k_AssetVersion` 13 -> 15) and `UniversalRenderPipelineGlobalSettings.asset`.

**Likely cause:** those migrations are only applied and saved once the Editor has run for a while, and `-quit` exits before that. A second `-batchmode -quit` launch did not save them either.

**Fix:** add a launch *without* `-quit`, using `-executeMethod` on a temporary Editor script that:

1. loads every `t:RenderPipelineAsset`,
2. waits about 50 `EditorApplication.update` ticks, restarting the count while `isCompiling` or `isUpdating`,
3. calls `AssetDatabase.SaveAssets()`, then `EditorApplication.Exit(0)`.

Remove the script and its `.meta` before committing.

## -executeMethod without -quit can idle forever

A domain reload can happen right *after* the method runs. It drops static `EditorApplication.update` callbacks, so the code that should call `Exit` never runs and the Editor idles with no error. It depends on timing, so it may work on one project and hang on the next.

**Fix:** set a `SessionState` flag, and re-subscribe from an `[InitializeOnLoadMethod]` when the flag is set. Entering play mode needs the same pattern. Also give every launch a timeout.

## Reading the result

- **Compile errors in the log aren't always final.** A first import can log `error CS...` and `Tundra build failed`, then recompile cleanly. Only count errors after the last `*** Tundra build success`, together with the exit code.
- **After a compile failure `ProjectVersion.txt` still shows the old version,** so report the compile errors first.
- **Force a real compile check:** rename `Library/ScriptAssemblies` and `Library/Bee` before the checking launch, so it can't pass on cached output.

## Packages

- **`com.unity.ads` 4.22 downloads and imports a dependency resolver into `Assets/` in batch mode, without asking.** Setting `UNITY_THISISABUILDMACHINE=1` makes it skip that.
- **Recommended package versions** for an Editor are in its own `Resources/PackageManager/Editor/manifest.json`.
- `com.unity.2d.tilemap.extras` installed from the old GitHub repo fails on 6000.7 (`GetInstanceID()` is an error, CS0619). Use the released package.

## Other gotchas

- **Injected helper scripts can clash with project classes.** A project's global class called `Path` beats a file-level `using System.IO`. Put the `using` lines inside the helper's own namespace.
- **Play mode writes PlayerPrefs and save files under the product name.** Change `productName` in the throwaway copy before playing, or the checks can overwrite real saves.
- **`Camera.Render()` right after `OpenScene` in edit mode** can give scrambled textures. Take screenshots after a few seconds of play mode. They never include Screen Space - Overlay UI.
- **Missing libraries:** a tracked `X.dll.meta` without a tracked `X.dll` means the repo can't compile from a fresh clone, usually because of `*.dll` in `.gitignore`.
- **Checkout folder name leaks into files** such as `.vscode/settings.json` (`<folder>.slnx`). Give a worktree's folder the original project folder's name, and leave editor files out of the upgrade commit.
- **Use `GIT_OPTIONAL_LOCKS=0` for read-only scans.** A plain `git status` can rewrite the index.
- **macOS sleep stalls a batch.** Run `caffeinate -i -w <pid>`, and measure time with a monotonic clock.
