---
id: cmu-mocap-bvh-to-unity-humanoid
type: reference
title: CMU mocap BVH → Blender → Unity Humanoid (plus clip-preview gotchas)
summary: "Working pipeline for the CMU Graphics Lab mocap (cgspeed BVH) into Unity Humanoid: re-bake onto the frame-1 T-pose, fix Blender's 250-frame padding, and render previews without culling or GPU-timeout traps."
tags:
  - unity
  - blender
  - mocap
  - bvh
  - humanoid
  - animation
  - cmu
status: verified
source_urls:
  - "http://mocap.cs.cmu.edu"
  - "https://github.com/una-dinosauria/cmu-mocap"
embedding_version: 1
---

# CMU mocap BVH → Unity Humanoid

Verified with Blender 4.5 and Unity 6.4 (URP).

## Source and licence
- The CMU Graphics Lab Motion Capture Database is "free for use in research and commercial projects worldwide".
  CMU asks for credit, and you may not resell the raw data.
- **BVH mirror:** `github.com/una-dinosauria/cmu-mocap`, which mirrors the cgspeed / B. Hahne 2010 "MotionBuilder-friendly"
  conversion.
  - Each raw file is at `raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/<SSS>/<S_TT>.bvh`, where
    the subject folder is zero-padded to 3 digits.
  - `cmu-mocap-index-text.txt` lists every clip as `id<TAB>description` and is easy to grep.
- In that mirror, subject 77 and subject 139 files are **byte-identical** (same take, two index entries). Check
  for duplicates with md5.

## What the data actually contains (checked on a retargeted mannequin)
- **Good:** sneaks and crouched walks (139, 136, 142_22), throws (124_01 pitch, 141_11, 124_12 underhand), hops
  with in-air turns (83_xx), one-foot hop (132_xx), ducks and dive rolls (127/128/134), getting up from face-down
  or from the back (140_xx).
- **Weak:**
  - Weapon combat: only two-handed swings (79_01 / 80_71 wood chopping, 124_07 baseball swing, 02_07–09
    swordplay, which comes from the early, noisy sessions).
  - No hit reactions or deaths.
  - No fingers.
- **"Animal (human subject)" clips** (subjects 28–32, 54, 55, 79, 80) are **standing pantomimes**, not
  quadruped motion.
- **All-fours crawl:** only 111_03 and 133_01/02, a slow hands-and-knees crawl.

## Conversion (Blender headless)
1. **Fix the rest pose.** The BVH rest pose is the ASF base pose, which has splayed legs, so it isn't a T-pose.
   The conversion adds a **T-pose as frame 1**. Make that the rest pose and re-bake:
   - Duplicate the armature.
   - Copy the frame-1 pose onto the copy and run `pose.armature_apply`.
   - Add a `COPY_TRANSFORMS` constraint per bone, pointing at the source armature.
   - Run `nla.bake(visual_keying=True, clear_constraints=True, bake_types={'POSE'})` from frame 2.
   - Shift the keys back to 0.
2. **Resample:** `import_anim.bvh(use_fps_scale=True)` with scene fps 30. This resamples from 120 fps when
   baking on integer frames.
3. **Trap: Blender pads clips to 250 frames.** `update_scene_duration=True` only *extends* the scene. Short clips
   keep the default `frame_end = 250` and get a frozen tail. Take the end frame from
   `action.frame_range[1]` instead.
4. **Scale:** units are about 1/0.056 m. Measure hips height in the frame-1 T-pose, scale to metres, apply scale
   with `transform_apply`, and **multiply the location keys yourself**.
5. **Export:** FBX, armature only, `add_leaf_bones=False`, `bake_anim=True`.

## Unity import
- Use `animationType = Human` and `CreateFromThisModel`. The MotionBuilder bone names auto-map to 22 Humanoid
  bones (LHipJoint, LowerBack and others are ignored).
- Root settings: `lockRootHeightY=true` and `heightFromFeet=true`. Leave XZ and rotation as root motion.
- **When you replace the FBX, reset `clipAnimations`.** The stored first and last frames otherwise keep the old
  clip length.

## Rendering clip previews: two traps
- **Animator culling silently stops PlayableGraph posing.** A model placed off-camera, or in a preview scene, stays
  in bind pose. Set `animator.cullingMode = AlwaysAnimate`.
  - With that set, `EditorSceneManager.NewPreviewScene()` + `PlayableGraph` (`SetTime` twice, then `Evaluate()`)
    works in edit mode.
  - Use BakeMesh proxies with `localScale = smr.transform.lossyScale`.
- **Never batch hundreds of `Camera.Render()` + `ReadPixels` calls in one editor call.** About 700 in a single
  frame caused "d3d12: Unrecoverable GPU device error", most likely a Windows TDR GPU timeout. It crashed the
  Editor and required a reboot. Render about 10 frames per call, release the RenderTexture, and pause between
  calls.
