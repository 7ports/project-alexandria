---
id: pico-8-macos-and-touch-input
type: reference
title: "PICO-8 on macOS (headless, export, shrinko8) and reading screen taps in the HTML export"
summary: "Mac binary path and first-launch hang, shrinko8 in a project venv, testing an HTML export in the iOS Simulator, and how touches on the canvas reach the cart as stat(32..34)."
tags:
  - pico-8
  - macos
  - ios
  - touch
  - html5
  - shrinko8
  - testing
status: verified-local
source_urls:
  - "https://www.lexaloffle.com/dl/docs/pico-8_manual.html"
embedding_version: 1
---

# PICO-8 on macOS, and reading screen taps in the HTML export

Verified with PICO-8 0.2.7 and shrinko 1.2.7.6 on Apple silicon, iOS 27.3 Simulator. Companion to the `pico-8` guide and `pico-8-mobile-distribution`.

## macOS
- **Binary:** `/Applications/PICO-8.app/Contents/MacOS/pico8`. The same switches as on Windows work: `-x`, `-home`, `-root_path`, `-volume 0`, `-export`.
- **First launch:** macOS must authorize the app. Until a person has opened it once and allowed it, a headless `-x` run just hangs.
- **Headless runs and an open window coexist.** Give headless runs their own `-home`, and kill only your own PID.
- **shrinko8 with Homebrew Python:** use a venv: `python3 -m venv .build/venv && .build/venv/bin/pip install shrinko`. This also brings Pillow.
- **Parallel tests:** run each test in its own copy of the project folder if the runner writes a fixed temp cart name.
- **Faster sim experiments:** if the game ticks every N frames, set N to 1 in the driver. Log as you go, so a timeout still leaves data.

## Taps on the game screen reach the cart
The default HTML shell converts a touch inside the canvas to `pico8_mouse = [x, y, button]` in 0-127 cart pixels. With devkit input on, the cart reads it like a mouse:

```lua
poke(0x5f2d,1)
-- in _update:
if stat(34)>0 then tx,ty=stat(32),stat(33) end
```

- Confirmed in Mobile Safari (Simulator): a synthetic touch at (96,64) read back as exactly 96,64.
- The on-screen d-pad and O/X buttons keep working at the same time.
- So tap-to-select needs no GPIO bridge and no custom shell.
- On-screen buttons are labelled O and X. Prompts that say "z" confuse phone players.

## Checking an export in the iOS Simulator without a GUI
1. Serve the export folder: `python3 -m http.server 8731 --bind 127.0.0.1`. The Simulator shares the Mac's localhost.
2. `xcrun simctl boot <udid>`, then `xcrun simctl openurl <udid> http://127.0.0.1:8731/`, then `xcrun simctl io <udid> screenshot out.png`.
3. `simctl` can't tap. In a test copy of `index.html`, dispatch `TouchEvent`s from a script and call `p8_run_cart()` after the first one.

Audio and real frame rate still need a physical phone: a scripted touch is not a real user gesture.
