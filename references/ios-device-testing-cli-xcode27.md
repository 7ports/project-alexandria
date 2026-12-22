---
id: ios-device-testing-cli-xcode27
type: reference
title: "iOS on-device testing from the command line (Xcode 27, free or paid Apple ID): gotchas"
summary: "Getting xcodebuild + devicectl to build, sign, install, launch and screenshot on a real iPhone without the Xcode GUI: Team ID only available from the certificate OU, missing WWDR G3 intermediate makes certs invalid, Developer Mode check before xcodebuild's timeout, trusting a new developer on the phone, devicectl JSON/simulator quirks, console session lifetime, and screenshot privacy."
tags:
  - ios
  - xcode
  - devicectl
  - xcodebuild
  - code-signing
  - apple-id
  - automation
  - unity
status: verified
embedding_version: 1
---

# iOS on-device testing from the command line (Xcode 27) — gotchas

Verified Dec 2026: Xcode 27.3, iPhone on iOS 27.2, free Apple ID ("Personal Team"), Unity-generated Xcode project. Applies to any Xcode project.

## One-time human steps (an agent can't do these)
1. On the phone: plug in, "Trust This Computer", then **Settings > Privacy & Security > Developer Mode** (restart, unlock, "Turn On"). The switch only appears after the phone has been connected to a Mac with Xcode.
2. Xcode > Settings > Accounts > + > Apple ID. A free Apple ID works: apps expire after 7 days, max 3 apps per device, no TestFlight / Game Center / IAP / push.
3. Xcode > Settings > Accounts > (Apple ID) > Manage Certificates > + > **Apple Development**.
4. After the first install, on the phone: **Settings > General > VPN & Device Management > (Apple ID under Developer App) > Trust.** Until then launch fails with "invalid code signature, inadequate entitlements or its profile has not been explicitly trusted".

## Finding the Team ID
- Automatic signing from the CLI needs `DEVELOPMENT_TEAM=<10 chars>`; without it: "Signing for … requires a development team".
- Xcode 27 doesn't store it anywhere readable. `defaults read com.apple.dt.Xcode DVTDeveloperAccountManagerAppleIDLists` holds only opaque account identifiers (not even the email).
- It **is** in the certificate subject's OU: `security find-certificate -a -c "Apple Development" -p | openssl x509 -noout -subject` → `OU=<TEAMID>`. (The 10-char code in parentheses in `security find-identity` output is a certificate ID, not the team.)

## "1 identities found / 0 valid identities found"
Keychains carried over from older setups often hold only the **WWDR CA that expired 2023-02-07**; current certificates chain to **WWDR G3**. Fix (no admin password needed for the login keychain):
```bash
d=$(mktemp -d) && curl -fsSL -o $d/AppleWWDRCAG3.cer https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer
security verify-cert -c $d/AppleWWDRCAG3.cer -p basic     # chains to the system Apple Root CA
security import $d/AppleWWDRCAG3.cer -k ~/Library/Keychains/login.keychain-db
```
G3 SHA-256: `DC:F2:18:78:C7:7F:41:98:E4:B4:61:4F:03:D6:96:D8:9C:66:C6:60:08:D4:24:4E:1B:99:16:1A:AC:91:60:1F`.

## devicectl quirks
- `xcrun devicectl list devices` **also lists Simulators** in Xcode 27 (`hardwareProperties.reality == "simulated"`, transport `sameMachine`). Filter them out when picking "the" device.
- `--json-output -` writes JSON to stdout but human-readable lines still go to stderr; capturing both together breaks parsing. Write to a file.
- Developer Mode is only reported by `devicectl device info details` (`deviceProperties.developerModeStatus`), not by `list devices`. Check it **before** `xcodebuild -destination id=<udid>`: with Developer Mode off, xcodebuild waits minutes and then says "Timed out waiting for all destinations".
- Screenshot: **`devicectl device capture screenshot --device <udid> --destination x.png`** (older write-ups say `device info screenshot`, which doesn't exist). There's also `device capture screenrecording`.
- `devicectl device process launch --console --terminate-existing --device <udid> <bundle-id>` streams the app's stdout. **Ending that session terminates the app.** Take screenshots while it's still running, e.g. from a background subshell.
- Running processes: `devicectl device info processes` → `result.runningProcesses[].executable` (file URLs ending `/<Exe>.app/<Exe>`).

## Screenshot privacy
A device screenshot captures whatever is on screen: home screen and wallpaper, notifications, other apps. Automation should confirm its own app's process is running (and was just launched in the foreground) before capturing, and skip the shot otherwise. If a shot shows something else, delete it at once and don't keep or share it.

## Timings
The first full Unity IL2CPP device build took about 7 minutes on an M4 Pro; incremental rebuilds and `--no-build` relaunches are much faster.
