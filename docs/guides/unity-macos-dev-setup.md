---
id: unity-macos-dev-setup
type: guide
title: Unity development on an Apple silicon Mac (coming from Windows) — setup and gotchas
summary: "Setting up a Mac for Unity 6 work with macOS/iOS targets: Rosetta 2 still required by the arm64 Editor (batch mode silently exits 0 without it), git-lfs before first open, Xcode vs Command Line Tools, .NET SDK for VS Code, BSD userland differences, cross-build limits, scripted iOS/Simulator/macOS builds and their gotchas (x86_64 Simulator default vs arm64-only Xcode 27 simulators, unity CLI provenance file breaking codesign, -o relative to cwd), and Apple's 2026 upload rules."
tags:
  - unity
  - macos
  - ios
  - apple-silicon
  - xcode
  - git-lfs
  - vscode
  - codesign
  - ios-simulator
  - windows-migration
status: verified
embedding_version: 1
---

# Unity on an Apple silicon Mac — setup and gotchas

Verified on an M-series Mac, macOS 26 (Tahoe), Unity 6000.4/6000.7, Xcode 27.3, Dec 2026, unless marked *researched*.

## Order of operations on a fresh Mac
1. **Rosetta 2** — `sudo softwareupdate --install-rosetta --agree-to-license`. Required even though the Unity 6 Editor binary is native arm64. Without it:
   - the GUI Editor (started from the Hub) sits on a "Rosetta 2 isn't installed" dialog using ~0 CPU, which looks like a hang;
   - **batch mode prints `Canceling DisplayDialog: Rosetta 2 isn't installed…` and exits 0 having done nothing** — `-createProject`, `-executeMethod` builds, everything. Never trust the exit code alone; check that the output exists and grep the log for `Canceling DisplayDialog`.
   - Check without sudo: `arch -x86_64 /usr/bin/true` fails with "Bad CPU type in executable" when Rosetta is missing.
   - Agents without a TTY can still run sudo steps with the user's consent via the standard macOS admin prompt: `osascript -e 'do shell script "<cmds>" with administrator privileges'` (the user types the password into the system dialog).
2. **git-lfs before opening any cloned project** — `brew install git-lfs && git lfs install && git -C <repo> lfs pull`. Homebrew git does not include LFS (Git for Windows does), so a clone made before this leaves pointer-stub text files where the assets should be; Unity imports them as broken assets.
   - Count stubs from **column 2** of `git lfs ls-files` (`-` = pointer only, `*` = content present). Don't grep for `" - "`: asset file names often contain it.
3. **Full Xcode** (App Store, or `xcodes` for several versions), not just the Command Line Tools. With only CLT, `xcode-select -p` is `/Library/Developer/CommandLineTools` and `xcodebuild` refuses to run. After install: `sudo xcode-select -s /Applications/Xcode.app`, `sudo xcodebuild -license accept`, `sudo xcodebuild -runFirstLaunch`. While the App Store is installing, `/Applications/Xcode.appdownload` exists. Simulator runtime: `xcodebuild -downloadPlatform iOS` (no sudo, several GB).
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
| macOS Mono / **IL2CPP** | yes (Mac IL2CPP only from a Mac Editor; module `mac-il2cpp`; needs full Xcode) |
| iOS | yes, Mac only (module `ios`; Unity writes an Xcode project) |
| Windows | **Mono only** (module `windows-mono`); Windows IL2CPP can't be cross-compiled, by design |
| Linux | IL2CPP via the cross-compiler (module `linux-il2cpp`) |

Module IDs: `unity install-modules --editor-version <v> --list --json` (`id`, `isInstalled`). `unity editors --json` only gives display names.

## Scripted builds (unity CLI 1.0 + `-executeMethod`) — gotchas
- **`unity build -o <relative path>` is resolved against the shell's current directory, not the project.** Always pass an absolute output path.
- **The CLI writes `unity-build.provenance.json` into the output folder.** For a macOS player that folder is the `.app` root, and `codesign` then fails with "unsealed contents present in the bundle root". Move the file out before signing.
- **iOS Simulator builds default to x86_64** (`PlayerSettings.iOS.simulatorSdkArchitecture`). Xcode 27 simulators are arm64-only, so `xcodebuild -sdk iphonesimulator -destination 'platform=iOS Simulator,name=…'` fails with "…platform doesn't match <app>'s supported platforms" for every simulator. Set `AppleMobileArchitectureSimulator.ARM64` for Simulator builds.
- A Unity 6000.4 iOS export compiles with Xcode 27.3 (verified: device build with `CODE_SIGNING_ALLOWED=NO`, and a Simulator build that launches).
- Restoring Player Settings after a scripted build without leaving a diff: `appleEnableAutomaticSigning` is serialized as an int (0 = never set, 1 = off, 2 = on) and the bool API can't write 0 back; the per-platform `scriptingBackend` map is usually `{}` and set-then-restore leaves an explicit entry. Save/restore the raw values via `SerializedObject` on `ProjectSettings/ProjectSettings.asset`, or don't touch a setting that already has the wanted value.
- Headless Simulator loop: `xcrun simctl boot <name>`, `simctl install`, `simctl launch --console-pty --terminate-running-process <name> <bundle-id>` (streams the player log; Ctrl-C/kill leaves the app running), `simctl io booted screenshot x.png`. No Simulator window is needed. `open -a Simulator` can fail right after installing Xcode (not yet registered); `open "$(xcode-select -p)/Applications/Simulator.app"` works.
- macOS signing: sign inside-out (`.dylib`/`.so`, then `.bundle`/`.framework`, then the app with entitlements) rather than `--deep`; `xattr -cr` first. Ad-hoc (`--sign -`) needs `--timestamp=none`. Mono players carry `Contents/MonoBleedingEdge` (add `cs.allow-jit`).

## Apple rules (*researched*, Dec 2026)
- App Store Connect uploads must be built with **Xcode 26+ / iOS 26 SDK** (since 2026-04-28), deployment target iOS 13+. From **April 2027: Xcode 27 / iOS 27 SDK, iOS 15+**.
- Xcode 27 needs macOS Tahoe 26.6+ and Apple silicon.
- Notarization is `xcrun notarytool` only (altool notarization ended Nov 2023); `altool --upload-app` still works for uploads but rejects *individual* App Store Connect API keys — use a Team key, or `xcodebuild -exportArchive` with `destination=upload`.
- CocoaPods trunk became read-only 2026-12-02; for Unity native deps use EDM4U with Swift Package Manager integration.
- Steam requires notarized Mac builds; Unity documents `cs.disable-library-validation` + `cs.disable-executable-page-protection` as minimum hardened-runtime entitlements; Steam overlay also wants `cs.allow-dyld-environment-variables`; never App Sandbox for Steam.

## Housekeeping
- Exclude each project's `Library/` from Time Machine: `tmutil addexclusion <project>/Library` (no sudo for the sticky form; check with `tmutil isexcluded`).
