---
id: unity-first-person-controller-cinemachine3-viewmodel
type: guide
title: "Unity: First Person Controller with Cinemachine 3 and a URP Overlay-Camera Viewmodel"
summary: "Recipe for an FPS rig in Unity 6 + URP + Input System + Cinemachine 3: CharacterController body, CameraRoot hard-locked by a CinemachineCamera, FP arms on a stacked overlay camera, weapons seated in procedurally posed fists, and fire/melee clips baked from camera-space weapon keyframes on per-arm masked Animator layers."
tags:
  - unity
  - cinemachine
  - first-person
  - fps
  - urp
  - input-system
  - viewmodel
  - fbx-import
  - animation
  - dual-wield
  - procedural-animation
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
Player  (CharacterController, PlayerInput, input reader, FP controller, weapons glue)
  CameraRoot  (eye point; script sets local pitch, body gets yaw)
    Viewmodel (sway/bob script; layer "Viewmodel")
      Arms model (Animator, layer "Viewmodel", shadows off)
        ...hand bone -> weapon pivot -> weapon model
Main Camera (Camera, CinemachineBrain, URP data; culling mask EXCLUDES Viewmodel)
  Viewmodel Camera (URP renderType = Overlay, culling = Viewmodel only, own FOV, near 0.01)
CM PlayerCamera (CinemachineCamera, Follow = CameraRoot,
                 + CinemachineHardLockToTarget + CinemachineRotateWithFollowTarget)
```

- The CM3 "first person" body is just **HardLockToTarget** (position) plus **RotateWithFollowTarget** (aim). Both have zero damping by default, so the view tracks the eye point exactly.
- Stack the overlay with `mainCam.GetUniversalAdditionalCameraData().cameraStack.Add(vmCam)`. Set the overlay's data `renderType = CameraRenderType.Overlay` and `renderShadows = false`.
- Benefits: the arms never clip into walls, the viewmodel FOV (about 60) is separate from the world (about 75), and there are no arm shadows. Set `SkinnedMeshRenderer.updateWhenOffscreen = true` and `Animator.cullingMode = AlwaysAnimate` on the arms.
- **Hip-fire aims down the camera centre ray, not the muzzle.** The muzzle only spawns the flash. Because of perspective, a gun pointing straight ahead at the lower left of the screen looks like it is pointing at the vanishing point. That is correct; don't "fix" it.
- The point light on the muzzle flash lights the viewmodel too (light culling ignores the camera stack). It is cheap and sells the shot.

## Input: poll actions instead of using SendMessages

- `FindAction("Player/Move")`, with the map-qualified name.
- `ReadValue` for axes, `IsPressed()` for held buttons, `WasPressedThisFrame()` for one-shots.
- Latch one-shots until they are consumed. For weapons, keep a short input buffer (about 0.15 s) so an early click still fires once the weapon is ready.
- Read the "cursor was unlocked" state **before** handling the relock click, so the click that recaptures the mouse doesn't also fire.
- Mouse look versus stick look: `lookAction.activeControl?.device is Pointer` means the value is a per-frame delta, so don't multiply by `deltaTime`.
- View recoil: queue degrees and apply `pending * (1 - exp(-speed*dt))` each frame. It reads as a kick rather than a snap.

## Crouch headroom

Sphere-cast up from the top of the current capsule. Use the `NonAlloc` variant and skip hits that are `IsChildOf(transform)`, otherwise the player's own collider blocks the check.

## Asset-pack import fixes (itch.io PSX-style packs)

- **Scale:** packs authored in Blender units often import 2-10x too large. Fix it with `ModelImporter.globalScale`.
- **Untextured FBX:** create URP materials and call `importer.AddRemap(new AssetImporter.SourceAssetIdentifier(typeof(Material), srcName), mat)`. Some FBXs have **no material slot at all** (`externalObjects: {}`). Wrap those in a prefab with `sharedMaterials` assigned.
- **FBX roots can carry their own transform.** Single-mesh FBXs often import with the mesh on the root, which has scale 100 and rotation (270,0,0). Code that sets `weapon.localScale = Vector3.one` or overwrites the rotation silently shrinks the model to nothing. **Always put models under a clean pivot GameObject** and express grip and muzzle data in the pivot's space. Measure that data by instantiating the model under an identity holder and reading `TransformPoint`ed vertices.
- **FP-arms orientation is undocumented.** The `.blend` camera is usually a showcase camera. Try candidate eulers in Play mode, `BakeMesh` the vertices into camera space, recentre, screenshot, compare. A flat cyan look means you are viewing faces from behind. For one pack the answer was (-90, 0, 0).

## Arming FP hands procedurally (no DCC round-trip)

This works when the hands pack only ships idle-style clips but you need weapon grips and attacks. Do it all in an editor script on the generic rig.

1. **Map the rig.** Dump the bone hierarchy with camera-local positions. Expect inconsistent `.L/.R` naming, so name arms by screen side. Non-deforming IK/control bones exported at the root can be ignored. Forearm-only arms are typically a chain root → 2 forearm bones → wrist → 5 fingers × 3.
2. **Find the curl axis by looking.** Add a close-up lab camera that renders only the viewmodel layer and capture it with `capture game_view --camera LabCam --source camera`. Rotate all finger bones ±50° about each local axis. Mirrored chains usually curl with opposite signs (here -Z on one hand, +Z on the other).
3. **Seat the weapon in the fist.**
   - Hand frame: grip axis = index knuckle → pinky knuckle; forward = wrist → middle knuckle, projected off the grip axis.
   - Fist centre = average of the knuckle positions and fingertip ends.
   - Weapon spec, in pivot space: grip point, grip axis (index → pinky end), forward (barrel or blade edge), up.
   - `rot = Frame(handGrip, handFwd) * Inverse(Frame(wGrip, wFwd))` with `Frame = LookRotation(ProjectOnPlane(fwd, grip), -grip)`. Then `pos = fistCentre - rot * gripPoint`, then `SetParent(wristBone, true)`.
   - Curl per weapon, since thick handles need less. If a handle is as thick as the hand, scale the **viewmodel** weapon down (0.75 worked) rather than fight the fingers.
4. **Author keys as weapon poses in eye space:** grip position plus pitch, yaw and roll relative to "pointing straight ahead" (`Inverse(LookRotation(fwd, up))`). For each sampled frame:
   - (a) Move the arm chain root rigidly so the weapon lands on target: `delta = target * Inverse(weapon.rotation)`, applied to the root rotation, then translate the root.
   - (b) **Re-aim the forearm from a virtual shoulder** below and behind the eye, about (±0.24, -0.5, -0.05). Use `FromToRotation(root→wrist, shoulder→wrist)`, shift the root back so the wrist stays put, then restore the wrist's world rotation. Without (b), large weapon rotations swing the sleeve end up into the lens.
5. **Bake.** Sample at 60 fps with smoothstep between keys and Slerp for rotation. Write `m_LocalRotation.*` for every arm bone and `m_LocalPosition.*` for the root. Flip quaternion sign when `Dot(prev, q) < 0`. Collapse constant tracks to two keys.
6. **Animator.**
   - Base layer: an `ArmedIdle` loop with a tiny breathing offset.
   - One **override layer per arm**, each with an `AvatarMask` that lists *every* transform under the animator root but marks only that arm's bones active.
   - Each layer: default **empty state** → AnyState transition on a trigger → action clip → exit-time transition back to empty. An empty override state with Write Defaults ON let the base pose through (verified), and both hands can act at once.
   - Sync gameplay timing (the melee hit delay) to the clip's strike key, and the cooldown to the clip length.

Inspect animation frames by freezing the animator: `animator.speed = 0; animator.Play(state, layer, normalizedTime); animator.Update(0)`, then capture. The CLI is too slow to catch a 50 ms flash or a 0.3 s swing live; force the effect on to judge it.

## Verifying without a human

In Play mode, `InputSystem.QueueStateEvent(Keyboard.current, new KeyboardState(Key.W, Key.LeftShift))` holds keys until the next event. For the mouse, use `new MouseState { buttons = 1 }` (left) or `2` (right), then `buttons = 0`. Teleport a CharacterController by disabling it, setting the transform, then re-enabling it. Read the result back, e.g. target health or the number of spawned impact marks.

The Editor must tick while unfocused: `unity command editor set_auto_tick`, then `editor.playmode start --run-in-background true`. Right after a recompile the CLI can report "No Pipeline instance found" for a few seconds while the domain reloads, so retry.

Additive URP Unlit from script: `_Surface=1`, `_Blend=2`, `_SrcBlend=_DstBlend=One`, `_ZWrite=0`, keyword `_SURFACE_TYPE_TRANSPARENT`, `renderQueue=3000`, `SetOverrideTag("RenderType","Transparent")`. When judging a muzzle flash, separate the sprite from the point light's glow on nearby surfaces; the light can look like the flash.
