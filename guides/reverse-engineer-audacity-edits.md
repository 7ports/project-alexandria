---
id: reverse-engineer-audacity-edits
type: guide
title: "Recovering how a clip was edited in Audacity (settings, autosaves, block files)"
summary: "Audacity keeps last-used effect settings, autosave project XML and session block audio on disk; read them (plus signal analysis) to recover an editing chain exactly."
tags:
  - audacity
  - audio
  - reverse-engineering
  - python
  - ffmpeg
  - windows
embedding_version: 1
---

# Recovering how a clip was edited in Audacity

When someone has finished audio clips but can't remember the editing steps, Audacity usually left the answer on disk. Check these before (or alongside) signal analysis.

## 1. Last-used effect settings: `pluginsettings.cfg`
- Windows: `%APPDATA%\audacity\pluginsettings.cfg` (Linux `~/.config/audacity/`, macOS `~/Library/Application Support/audacity/`).
- Section names are base64 with escaped `=` (`[pluginsettings/base64\:RWZm...\=\=/private/CurrentSettings]`). Strip the backslashes, pad, base64-decode: you get `Effect_Audacity_Audacity_Reverb` etc.
- Each effect has `FactoryDefaults` and `CurrentSettings` `Parameters=` lines. Any effect whose current differs from factory was used at some point, with exactly those values (e.g. `Change Pitch Percentage="-20" SBSMS="1"`, `Distortion Type="Hard Clipping" Threshold_dB=...`).
- Caveat: it's the *last* use only, and gives no order; some entries are one-off experiments. Confirm each against the audio.
- Gotcha writing the decoder from a bash heredoc: backslashes in the regex/`replace('\\', '')` can get mangled; write the script to a file with an editor tool or use `chr(92)`.

## 2. Autosave project XML (Audacity 2.x)
- `%APPDATA%\audacity\AutoSave\*.autosave` (2.x; 3.x uses `.aup3` SQLite instead).
- Binary "XML": header `<?xml autosave>`, then typed records: one byte type (0 StartTag, 1 EndTag, 2 String, 3 Int, 4 Bool, 5 Long, 6 LongLong, 7 SizeT, 8 Float(+int digits), 9 Double(+int digits), 10 Data, 11 Raw, 12 Push, 13 Pop, 14 Name), then a little-endian short id; Name = short id + short byte length + UTF-16LE text (wxChar on Windows); String/Data/Raw = int length + UTF-16LE. SizeT is 4 bytes on the 32-bit build.
- Gives tracks (names often = imported file names, so you learn which SFX were layered), mute/solo, track gain/pan, clip offsets, and each clip's block file names.

## 3. The audio itself: session block files
- 2.x keeps blocks under the temp dir from `audacity.cfg` `[Directories] TempDir` (Windows default `%LOCALAPPDATA%\Audacity\SessionData\project<N>\e08\d08\<id>.au`), often long after the session.
- Each `.au`: magic `.snd` (big-endian) or `dns.` (little-endian), then data offset, size, encoding (6 = float32), rate, channels; samples start at the data offset (summary data sits before it). Concatenate a clip's blocks in order and you have every track's intermediate audio, pre-mix and pre-export.

## 4. Signal checks that pin settings down
- **Hard clipping** leaves many samples at one exact value. Audacity Distortion "Hard Clipping" output ceiling = thr x (1 + (1/thr - 1) x makeup%/100) with thr = 10^(dB/20); e.g. -0.73 dB, 95% -> 0.99597 (-0.035 dBFS).
- **Pitch change at constant tempo** (Change Pitch): fit the harmonic fine structure of the log spectrum (detrended) of matching words against frequency-scaled versions; -20% = -3.86 semitones. Durations/envelope timing stay equal (Change Speed would change both).
- **Stereo from a mono take** (L/R corr ~0.87, side ~12 dB under mid) points to Reverb with Stereo Width > 0 on a stereo track.
- **MP3 exports from Audacity's float engine keep overs**: decoded peaks above 0 dBFS mean gain (e.g. track gain) after the last limiter/clipper. The LAME info tag in the file shows encoder settings (`LAME3.100`, VBR method, lowpass x100 Hz), so an earlier-than-expected HF ceiling is an effect, not the encoder.
- Analysis without installing anything globally: `uv run -q --with numpy --with scipy --with matplotlib python script.py`; decode with `ffmpeg -i in.mp3 -c:a pcm_f32le out.wav`.
