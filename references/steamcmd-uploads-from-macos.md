---
id: steamcmd-uploads-from-macos
type: reference
title: steamcmd uploads from macOS
summary: "Installing, logging in and uploading SteamPipe builds from a Mac, and what differs from Windows"
tags:
  - steam
  - steamcmd
  - steampipe
  - macos
  - unity
embedding_version: 1
---

# steamcmd uploads from macOS

Companion to the `steamcmd-steampipe-uploads` guide, which covers Windows. A Mac can build a Windows game and upload it to Steam.

- **Install:** `brew install --cask steamcmd`. It updates itself on first run.
- **First login:** in a real terminal, `steamcmd +login <username>`, then password and Steam Guard, then `quit`. No browser or QR sign-in was found.
- **Later runs:** `+@NoPromptForPassword 1 +login <username>` prints "Logging in using cached credentials." Close stdin so a prompt can't hang the script.
- **Login token:** kept in `config.vdf` under `~/Library/Application Support/Steam/config/`. It grants account access: never print or commit it.
- **Build scripts:** the same app and depot VDF files work with forward-slash absolute paths.
- **Harmless noise:** "Unexpected thread race for CIOPollingHelper construction", "BIsValid()" and "work processing queue not empty".
- **Success:** as on Windows, look for `Successfully finished AppID <id> build (BuildID <n>)`, not the exit code.
- **The upload log doesn't mention SetLive.** `+app_info_print <appid>` doesn't settle it for a password-protected branch: it lists only the public branch and `"privatebranches" "1"`. Check App Admin > SteamPipe > Builds instead.
