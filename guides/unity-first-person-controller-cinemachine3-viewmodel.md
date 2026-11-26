---
id: unity-first-person-controller-cinemachine3-viewmodel
type: guide
title: "Unity: First Person Controller with Cinemachine 3 and a URP Overlay-Camera Viewmodel"
summary: "Recipe for an FPS rig in Unity 6 + URP + Input System + Cinemachine 3: CharacterController body, a CameraRoot that a CinemachineCamera hard-locks to, FP arms drawn by a stacked overlay camera, and fixes for asset-pack imports (missing materials, wrong scale, unknown arm orientation)."
tags:
  - unity
  - cinemachine
  - first-person
  - fps
  - urp
  - input-system
  - viewmodel
  - fbx-import
status: active
source_urls:
  - "https://docs.unity3d.com/Packages/com.unity.cinemachine@3.1/manual/CinemachineHardLockToTarget.html"
  - "https://docs.unity3d.com/Packages/com.unity.render-pipelines.universal@17.0/manual/camera-stacking.html"
embedding_version: 1
---

# Unity: First Person Controller with Cinemachine 3 and a URP Overlay Viewmodel

Verified on Unity 6.4 (`6000.4.x`), URP 17.4, `com.unity.inputsystem` 1.19 and `com.unity.cinemachine` 3.1.8 (latest on the registry as of 2026-11). Companion to [[unity-third-person-controller-mixamo]].

## Rig layout

```
Player  (CharacterController, PlayerInput, input reader, FP controller)
  CameraRoot  (eye point; script sets local pitch, body gets yaw)
    Viewmodel (sway/bob script; layer "Viewmodel")
      Arms model (Animator, layer "Viewmodel", shadows off)
Main Camera (Camera, CinemachineBrain, URP data; culling mask EXCLUDES Viewmodel)
  Viewmodel Camera (URP renderType = Overlay, culling = Viewmodel only, own FOV, near 0.01)
CM PlayerCamera (CinemachineCamera, Follow = CameraRoot,
                 + CinemachineHardLockToTarget + CinemachineRotateWithFollowTarget)
```

- The CM3 "first person" body is just **HardLockToTarget** (position) plus **RotateWithFollowTarget** (aim). Both have zero damping by default, so the view tracks the eye point exactly. The controller rotates the transforms and Cinemachine copies them.
- Stack the overlay with `mainCam.GetUniversalAdditionalCameraData().cameraStack.Add(vmCam)`. Set the overlay's data `renderType = CameraRenderType.Overlay` and `renderShadows = false`.
- Benefits: the arms never clip into walls, the viewmodel FOV (about 60) is separate from the world FOV (about 75), and the arms cast no shadows. Set `SkinnedMeshRenderer.updateWhenOffscreen = true` and `Animator.cullingMode = AlwaysAnimate` on the arms. The base camera culls their layer, so this avoids any visibility-culling surprises.
- Keep the arms under `CameraRoot` inside the player prefab, not under the Main Camera, so the prefab stays self-contained. Because the camera is hard-locked to CameraRoot, the result looks identical.

## Input: poll held buttons instead of relying on SendMessages

Read the actions straight from `PlayerInput.actions`:
- `FindAction("Player/Move")`, using the map-qualified name.
- `ReadValue<Vector2>()` for move and look, `IsPressed()` for sprint and crouch, `WasPressedThisFrame()` for jump, latched until the controller consumes it.

Polling sidesteps the question of whether release messages fire for Button actions, and `notificationBehavior` can stay `InvokeCSharpEvents` with no subscribers.

Mouse look versus stick look: `lookAction.activeControl?.device is Pointer` means the value is a per-frame delta, so don't scale it by `deltaTime`. Otherwise it is a held stick position: multiply by degrees/sec and `deltaTime`.

## Crouch headroom

Before standing up, sphere-cast up from the top of the current capsule. Use the `NonAlloc` variant and **skip hits that are `IsChildOf(transform)`**, otherwise the player's own collider blocks the check. Move `CharacterController.height`/`center` and CameraRoot's local y together.

## Asset-pack import fixes (itch.io PSX-style packs)

- **Wrong scale is common.** Packs authored in Blender units often import 2-10x too large. Fix it with `ModelImporter.globalScale`, not the transform, so every instance is correct.
- **Untextured FBX:** create URP/Lit materials and call `importer.AddRemap(new AssetImporter.SourceAssetIdentifier(typeof(Material), srcName), mat)` for each embedded material sub-asset, then `SaveAndReimport()`.
  - **Gotcha:** some FBXs contain **no material slot at all**. Unity shows the pipeline default "Lit" and `externalObjects: {}`, and there is nothing to remap. Wrap the model in a prefab with `sharedMaterials` assigned instead.
- **FP-arms orientation is undocumented.** The `.blend` camera is usually a showcase camera, not the FP eye, so don't trust it. Reliable approach in Play mode:
  1. Rotate candidate eulers.
  2. `SkinnedMeshRenderer.BakeMesh` and transform the vertices into camera-local space.
  3. Recentre the bounds at roughly (0, -0.2, 0.35).
  4. Capture a screenshot of each candidate and compare them side by side.

  A uniform flat-colour (e.g. cyan) look means you are seeing the mesh from inside or behind, so pick another axis. For one Blender-exported pack the answer was (-90, 0, 0) about X.

## Verifying movement without a human

In Play mode, `InputSystem.QueueStateEvent(Keyboard.current, new KeyboardState(Key.W, Key.LeftShift))` holds keys until the next state event. Script-eval it, wait, then read position, velocity, grounded state and capsule height. Queue `new KeyboardState(Key.Space)` and then `new KeyboardState()` for a tap. The Editor must tick while unfocused: run `unity command editor set_auto_tick` and start Play mode with `editor.playmode start --run-in-background true` (the command is `start`, not `enter`).
