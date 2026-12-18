---
id: audacity-effects-headless-port
type: guide
title: Running Audacity effects headless (port from source) and compiling C++ with zig via uv
summary: "Audacity has no headless mode; port its effects (Normalize, SBSMS Change Pitch, SoX Reverb, Distortion) from source for sample-exact batch processing. Compile C++ on Windows without Visual Studio via `uv run --with ziglang python -m ziglang c++`."
tags:
  - audacity
  - audio
  - dsp
  - headless
  - zig
  - uv
  - windows
  - c++
  - sbsms
  - reverb
status: verified
source_urls:
  - "https://github.com/audacity/audacity/tree/Audacity-2.4.2/src/effects"
  - "https://pypi.org/project/ziglang/"
embedding_version: 1
---

# Running Audacity effects headless

## Summary
Audacity (2.x and 3.x) has no batch or background mode. mod-script-pipe only works with the full GUI open, and it stalls on modal dialogs such as crash recovery or "Use this module?". For unattended, repeatable processing, port the effects from Audacity's source. Doing so for Normalize, Change Pitch (SBSMS), Reverb and Distortion/Hard Clipping matched a real Audacity 2.4.2 render to float rounding: r = 1.00000, residual −93 dB.

## mod-script-pipe facts, if you still want the GUI route
- Pipes on Windows: `\\.\pipe\ToSrvPipe` (write) and `\\.\pipe\FromSrvPipe` (read). Terminate each command with `\r\n\0`. A reply ends with `BatchCommand finished: OK` followed by a blank line.
- `audacity.cfg` `[Module] mod-script-pipe=` takes these values in 2.4: 0 disabled, 1 enabled, 2 ask, 3 failed, 4 new. "New" means the module is not loaded.
- Effect command keys are exactly the `Parameters=` strings in `pluginsettings.cfg`, e.g. `Distortion: Type="Hard Clipping" Threshold_dB=-0.73 Parameter_1=95 ...`.

## Porting notes (Audacity 2.4.2 source, tag `Audacity-2.4.2`)
- **Normalize** (`Normalize.cpp`): optionally subtract the DC mean, then multiply by `10^(PeakLevel/20) / peak`. With StereoIndependent=0, one gain is applied to both channels.
- **Reverb** (`Reverb_libSoX.h`, `Reverb.cpp`): a SoX/Freeverb design.
  - Each input channel has its own reverb_t with a pre-delay FIFO. Each reverb_t has 1 or 2 filter arrays (stereo width > 0 on a *stereo* track gives 2; a mono track gets none of the spread).
  - Output channel w = `dry * in_w + 0.5 * (wetL[w] + wetR[w])`.
  - A filter array is 8 parallel combs, each with a one-pole lowpass in its feedback loop, then 4 series allpasses (gain 0.5), then a one-pole highpass and a one-pole lowpass, times `gain = dB(wet) * 0.015`.
  - Everything is linear, so each element is an exact `scipy.signal.lfilter`:
    - comb: `b = z^-d (1 - damp z^-1)`, `a = 1 - damp z^-1 - fb (1 - damp) z^-d`
    - allpass: `b = -1 + 1.5 z^-d`, `a = 1 - 0.5 z^-d`
  - Gotchas:
    - The stereo `offset` sign alternates on every comb and then continues alternating through the allpasses.
    - The allpasses run from last to first.
    - Sizes use `(size_t)(scale * rate/44100 * (len + 12 * offset) + .5)`, where scale applies to combs only.
    - feedback = `1 - exp((reverberance - b) / (a * b))`, with `a = -1/ln(0.7)` and `b = 100 / (ln(0.02) * a + 1)`.
    - damping = `hf/100 * 0.3 + 0.2`.
    - The highpass and lowpass corners are MIDI notes: `72 ∓ tone/100 * 48`.
- **Distortion, Hard Clipping** (`Distortion.cpp`):
  - Parameter_1 ("Drive") is a **pre-gain**: `sample *= 1 + P1/100`. It isn't just a label.
  - The table has 2049 entries (STEPS 1024), with linear interpolation and the index clamped, so inputs beyond ±1 are clamped.
  - Output = `table(x) * ((1 - P2) + P2 / threshold)`. The ceiling is therefore `0.05*thr + 0.95` when P2 = 95.
- **Change Pitch, "high quality stretching"** (`SBSMSEffect.cpp`): this is libsbsms 1.5 from `lib-src/sbsms`.
  - Call path: `Slide(SlideConstant, 1, 1)` for rate, `Slide(SlideConstant, ratio, ratio)` for pitch, `SBSMSQuality(&SBSMSQualityStandard)`, `SBSMS(channels, quality, true)`.
  - Input goes through `Resampler(cb, SlideIdentity)` at 44.1 kHz, inside an `SBSMSInterfaceSliding` subclass whose `samples()` reads from that resampler, with presamples 0 for a whole-track selection.
  - Output is read through another `Resampler(postCB, SlideIdentity)` that calls `sbsms.read(iface, buf, getInputFrameSize())`, in 512-frame chunks, until `getSamplesToOutput()` samples have come out.
  - The ratio is `1 + percent/100`.
  - Feeding it the same way gives bit-near-identical output.
  - Build: `config.h` needs `HAVE_LRINT` and `HAVE_LRINTF`. Without them, `real.h` falls back to MSVC `_asm` blocks that clang rejects. Leave `ENABLE_SSE` and `MULTITHREADED` off.
  - `std::vector<float[2]>` does not compile with libc++. Use `new audio[n]`.

## Compiling C/C++ on Windows with no Visual Studio C++ tools
```bash
uv run -q --with ziglang python -m ziglang c++ -O2 -std=c++14 -Iinclude src/*.cpp main.cpp \
  -o tool.exe -target x86_64-windows-gnu
```
- This is ephemeral: the PyPI `ziglang` wheel bundles clang, libc++ and mingw headers, and nothing is installed system-wide.
- The first run downloads about 50 MB; later runs come from uv's cache.
- It produces a self-contained exe. Delete the `.pdb` it writes if you don't need it.
