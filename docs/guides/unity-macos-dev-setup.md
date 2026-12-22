---
id: unity-macos-dev-setup
type: guide
title: unity-macos-dev-setup
embedding_version: 1
---

---
id: unity-macos-dev-setup
type: guide
title: Unity development on an Apple silicon Mac (coming from Windows) — setup and gotchas
summary: "Setting up a Mac for Unity 6 work with macOS/iOS targets: Rosetta 2 is still required by the arm64 Editor (batch mode silently exits 0 without it), git-lfs before first open, Xcode vs Command Line Tools, .NET SDK for VS Code, BSD userland differences, cross-build limits, and Apple's 2026 upload rules."
tags:
  - unity
  - macos
  - ios
  - apple-silicon
  - xcode
  - git-lfs
  - vscode
  - windows-migration
status: verified
embedding_version: 1
---

# Unity on an Apple silicon Mac — setup and gotchas

Verified on an M-series Mac, macOS 26 (Tahoe), Unity 6000.4/6000.7, Dec 2026, unless marked *researched*.

## Order of operations on a fresh Mac
1. **Rosetta 2** — `sudo softwareupdate --install-rosetta --agree-to-license`. Required even though the Unity 6 Editor binary is native arm64. Without it:
   - the GUI Editor (started from the Hub) sits on a "Rosetta 2 isn't installed" dialog using ~0 CPU, which looks like a hang;
   - **batch mode prints `Canceling DisplayDialog: Rosetta 2 isn't installed…` and exits 0 having done nothing** — `-createProject`, `-executeMethod` builds, everything. Never trust the exit code alone; check that the output exists and grep the log for `Canceling DisplayDialog`.
   - Check without sudo: `arch -x86_64 /usr/bin/true` fails with "Bad CPU type in executable" when Rosetta is missing.
2. **git-lfs before opening any cloned project** — `brew install git-lfs && git lfs install && git -C <repo> lfs pull`. Homebrew git does not include LFS (Git for Windows does), so a clone made before this leaves pointer-stub text files where the assets should be; Unity imports them as broken assets.
   - Count stubs from **column 2** of `git lfs ls-files` (`-` = pointer only, `*` = content present). Don't grep for `" - "`: asset file names often contain it.
3. **Full Xcode** (App Store, or `xcodes` for several versions), not just the Command Line Tools. With only CLT, `xcode-select -p` is `/Library/Developer/CommandLineTools` and `xcodebuild` refuses to run. After install: `sudo xcode-select -s /Applications/Xcode.app`, `sudo xcodebuild -license accept`, `sudo xcodebuild -runFirstLaunch`. While the App Store is installing, `/Applications/Xcode.appdownload` exists.
4. **.NET SDK for VS Code's C# Dev Kit** — the official `.pkg` needs an admin password, so `brew install --cask dotnet-sdk` fails non-interactively. Agent-friendly route: `brew fetch --cask dotnet-sdk && open "$(brew --cache --cask dotnet-sdk)"` (checksum-verified download, Apple's installer GUI for the password). It adds `/usr/local/share/dotnet` via `/etc/paths.d`, so only new shells see `dotnet`. VS Code extensions: `visualstudiotoolsforunity.vstuc` + `ms-dotnettools.csdevkit`; the project needs package `com.unity.ide.visualstudio`. VS Code's CLI lives at `/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code` if `code` isn't on PATH.

## Paths that differ from Windows
| What | Windows | macOS |
|---|---|---|
| Editor log | `%LOCALAPPDATA%\Unity\Editor\Editor.log` | `~/Library/Logs/Unity/Editor.log` |
| Player log | `%USERPROFILE%\AppData\LocalLow\<Co>\<Product>\Player.log` | `~/Library/Logs/<Co>/<Product>/Player.log` |
| `unity` CLI 1.x | `%LOCALAPPDATA%\Unity\bin\unity.exe` | `~/.unity/bin/unity` (on PATH) |
| Editor binary | `...\Hub\Editor\<v>\Editor\Unity.exe` | `/Applications/Unity/Hub/Editor/<v>/Unity.app/Contents/MacOS/Unity` |

- The Hub launches the Editor with **`-projectpath`** (lower case) on macOS. Process matching like `pgrep -f "Unity.*-projectPath"` misses it; use `pgrep -fi`.

## Shell differences that break scripts written for Git Bash
- `/bin/bash` is **3.2** (no associative arrays, `${x,,}`, `mapfile`). BSD `sed -i ''`, `date`, `stat`, no `grep -P`.
- **No `timeout` command.** Portable fallback: `timeout() { local s="$1"; shift; perl -e 'alarm shift; exec @ARGV' "$s" "$@"; }`.
- **Executable bits:** Windows commits drop them. Git **silently skips a hook that isn't executable** — e.g. a secret-scanning pre-commit hook copied onto a Mac does nothing until `chmod +x`. Fix the tracked file with `git update-index --chmod=+x`.
- Homebrew's Python refuses `pip install --user` (externally managed). Use `uv tool install <pkg>` (lands in `~/.local/bin`, which may not be on PATH) or a venv.
- 7-Zip: `brew install sevenzip` (provides `7zz`, and currently `7z`).

## What a Mac can build
| Target | From the Mac Editor |
|---|---|
| macOS Mono / **IL2CPP** | yes (Mac IL2CPP only from a Mac Editor; module `mac-il2cpp`) |
| iOS | yes, Mac only (module `ios`; Unity writes an Xcode project) |
| Windows | **Mono only** (module `windows-mono`); Windows IL2CPP can't be cross-compiled, by design |
| Linux | IL2CPP via the cross-compiler (module `linux-il2cpp`) |

Module IDs: `unity install-modules --editor-version <v> --list --json` (`id`, `isInstalled`). `unity editors --json` only gives display names.

## Apple rules (*researched*, Dec 2026)
- App Store Connect uploads must be built with **Xcode 26+ / iOS 26 SDK** (since 2026-04-28), deployment target iOS 13+. From **April 2027: Xcode 27 / iOS 27 SDK, iOS 15+**.
- Xcode 27 needs macOS Tahoe 26.6+ and Apple silicon.
- Notarization is `xcrun notarytool` only (altool notarization ended Nov 2023); `altool --upload-app` still works for uploads but rejects *individual* App Store Connect API keys — use a Team key, or `xcodebuild -exportArchive` with `destination=upload`.
- CocoaPods trunk became read-only 2026-12-02; for Unity native deps use EDM4U with Swift Package Manager integration.
- Steam requires notarized Mac builds; Unity documents `cs.disable-library-validation` + `cs.disable-executable-page-protection` as minimum hardened-runtime entitlements; Steam overlay also wants `cs.allow-dyld-environment-variables`; never App Sandbox for Steam.

## Housekeeping
- Exclude each project's `Library/` from Time Machine: `tmutil addexclusion <project>/Library` (no sudo for the sticky form; check with `tmutil isexcluded`).
