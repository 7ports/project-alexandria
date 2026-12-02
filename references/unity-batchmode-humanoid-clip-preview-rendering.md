---
id: unity-batchmode-humanoid-clip-preview-rendering
type: reference
title: "Unity: rendering Humanoid clip previews in edit/batch mode (PlayableGraph + baked meshes)"
summary: "How to render accurate pose contact sheets of Humanoid FBX clips headlessly. Covers PlayableGraph evaluation, why SkinnedMeshRenderer shows stale skinning under manual Camera.Render, NewPreviewScene, Temp being wiped on exit, and BakeMesh scale semantics."
tags:
  - unity
  - humanoid
  - animation
  - batchmode
  - skinnedmeshrenderer
  - playables
  - verification
embedding_version: 1
---

# Unity: rendering Humanoid clip previews in edit/batch mode

Verified on Unity 6.4 with URP, run through `Unity.exe -batchmode -projectPath <p> -executeMethod <Class.Method>`, without `-nographics` so the GPU is available.

## Posing: use a PlayableGraph

`AnimationClip.SampleAnimation` does nothing for an FBX Humanoid clip in edit mode. A manual PlayableGraph does drive the muscles:

```csharp
var graph = PlayableGraph.Create("Preview");
graph.SetTimeUpdateMode(DirectorUpdateMode.Manual);
var output = AnimationPlayableOutput.Create(graph, "Out", animator);
var playable = AnimationClipPlayable.Create(graph, clip);
output.SetSourcePlayable(playable);
playable.SetTime(t); playable.SetTime(t);   // set twice after a jump
graph.Evaluate();                            // bones now hold the pose
```

## Trap: the SkinnedMeshRenderer shows stale skinning

After `graph.Evaluate()` the bone transforms are correct, but a manual `camera.Render()` in edit or batch mode draws the **last skinned vertices, moved along with the root bone**. Skinning only runs in the player loop.

**Symptom:** the whole character tilts or slides rigidly like a plank, with its limbs frozen in the bind pose or stored default pose. That looks exactly like a broken rig or a bad T-pose, and can send you off "fixing" the model.

**Check:** read the hand and elbow positions with `animator.GetBoneTransform`. If they move between samples but the picture doesn't, the renderer is the problem, not the rig.

**Fix:** hide the skinned renderers and draw baked copies, re-baked before every render:

```csharp
skin.BakeMesh(mesh, true);
proxy.SetPositionAndRotation(skin.transform.position, skin.transform.rotation);
proxy.localScale = skin.transform.lossyScale;   // baked vertices did NOT include the renderer's scale
```

The scale note above was measured. With `useScale: true`, the renderer's transform scale was still needed: `TransformPoint` gave the right height, while a scale-1 matrix was off by about 3x. Check this against a known height on your own model.

## Batch-mode scene and output gotchas

- `EditorSceneManager.NewScene(..., Additive)` throws *"Cannot create a new scene additively with an untitled scene unsaved"* in batch mode. Instead use `EditorSceneManager.NewPreviewScene()`, set `camera.scene = previewScene`, and close it with `ClosePreviewScene`. A preview scene also works from a menu item without touching the user's open scenes.
- **Unity empties `Temp/` when it exits.** Batch output written there disappears. Pass an output folder argument and read it with `System.Environment.GetCommandLineArgs()`.
- Call `EditorApplication.Exit(0 or 1)` from the batch method so the process exit code reflects success.

## Camera angle

A front or three-quarter view foreshortens arms that reach toward the camera, which is exactly the zombie-walk pose, so they look folded into the torso. A mostly side-on view from one flank shows reach and torso lean clearly.

## A useful report alongside the sheet

For each sample, record:
- The lowest skinned vertex Y relative to the character root, to check ground contact.
- Left and right elbow and hand positions in root space, to catch stuck or mirrored limbs.

Mixamo clips on a body with different proportions commonly sink the feet by a few centimetres. Lift the model child to compensate.
