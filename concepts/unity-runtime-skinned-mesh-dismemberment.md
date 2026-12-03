---
id: unity-runtime-skinned-mesh-dismemberment
type: concept
title: Runtime dismemberment of any Unity Humanoid skinned mesh
summary: "Segment map from skin weights + connected pieces, mesh cutting along chunk planes with interpolated bone weights, wound craters fanned from hole rims inside the skinned mesh, BakeMesh severed pieces, runtime ragdoll hitboxes, effects gotchas."
tags:
  - unity
  - urp
  - skinned-mesh
  - dismemberment
  - gore
  - ragdoll
  - humanoid
  - mesh-cutting
embedding_version: 1
---

# Runtime dismemberment of any Unity Humanoid skinned mesh (no authored data)

A model-agnostic way to make humanoid enemies lose limbs and have chunks blown out, driven only by the Humanoid avatar and skin weights.

## Segment map (build once per mesh, cache by `sharedMesh`)
- Map each `HumanBodyBones` bone to a body segment (pelvis, chest, head, upper arm / forearm / hand, thigh / shin / foot). Unmapped helper bones inherit the segment of their nearest mapped ancestor.
- Per-vertex segment weight = the sum of its `boneWeights` by segment.
- **Connected pieces first.** Weld vertices by quantised position, because flat shading and UV seams split vertices and every triangle would otherwise be its own island. Then union-find over the triangles.
  - If one segment owns ≥ 90% of a piece's weight, assign the whole piece to it.
  - A piece split between a parent and child segment (a ball joint) goes to the child when the child holds ≥ 35%, so the severed limb keeps its joint ball.
  - Anything else is a smooth-skinned body: assign triangle by triangle by argmax.
- Store segment geometry in the **joint bone's local space** using the bind poses (`bindposes[b] * v`). That space stays stable under animation, so it is valid for hitboxes and chunk centroids in any pose.

## Chunks: cut the mesh, don't bin whole triangles
- Binning whole triangles into chunks leaves saw-tooth edges, because low-poly triangles are long. Instead, split triangles along the chunk planes:
  - planes perpendicular to the segment axis (slices);
  - for the torso, also two planes through the axis at 45°, giving front, back, left and right patches. Full-width torso slices leave the upper body floating.
- Use Sutherland–Hodgman clipping per plane, then fan triangulation. Share new vertices by (edge, plane) key.
- Interpolate every attribute, including `BoneWeight`: merge the 8 influences, keep the top 4, renormalise.
- Copy the bind poses across, and assign the cut mesh to every instance. It looks identical while intact.

## Filling the hole a chunk leaves (wound crater)
- A back-face "interior" pass looks bad:
  - With a Lit material, back faces keep their outward normals and pick up grazing sky reflections, so they read pale grey.
  - Even Unlit, the jagged see-through edges read as messy splatter.
- Better approach: cap the hole with geometry inside the skinned mesh itself.
  1. Find the **rim**: edges where a kept triangle meets a removed one. Match edges by welded vertex ids, because cut vertices on neighbouring flat-shaded faces are distinct indices at the same position.
  2. Split the rim into connected loops with union-find. A slice through a limb leaves two loops, one above and one below.
  3. For each loop, add a centre vertex at the rim centroid, minus the loop normal × (0.35 × mean rim radius), so the cap is a shallow crater. The loop normal is the sum of `cross(a - b, c - b)` over the fan.
  4. Give the centre vertex the rim's averaged bone weights (top 4).
  5. Duplicate the rim vertices with the loop normal, and emit triangles `(b', a', centre)` for each kept-triangle edge `(a, b)`. That is the reverse winding of the kept edge, so the cap faces out of the hole.
  6. Put these triangles in an extra submesh with a red material.
- Rebuild a segment's craters from scratch whenever another of its chunks goes, so merged holes become one crater. Hide the craters along with their segment.
- After appending vertices, set every attribute list with the same count, set `boneWeights`, and reassign `sharedMesh`.

## Runtime
- **Hide a segment or chunk:** on the first wound, copy the mesh per enemy, then `SetTriangles` with only the kept triangles. Animation is unaffected.
- **Severed piece:** `BakeMesh` the renderers and keep the removed triangles plus their craters. Convert to world space with `skin.transform.localToWorldMatrix`, then into the joint's frame. Add a Rigidbody and a BoxCollider from the bounds.
- **Hitboxes:** put a collider on a child of each joint bone, rotated so `FromToRotation(up, axis)`. Add a kinematic Rigidbody and a CharacterJoint to the parent segment. On death, set `isKinematic = false` and disable the Animator.
- **One-hit joint cuts:** a melee hit within (joint thickness + margin) of the struck segment's own joint, or of a child segment's joint, severs that joint outright.
- The FBX import needs **Read/Write enabled**.
- When flashing a hit colour with a `MaterialPropertyBlock`, use `SetPropertyBlock(block, 0)` so extra submesh materials keep their colour.

## Effects gotchas
- Blood decals spawned from a gib chunk's `OnCollisionEnter` must ignore collisions with other debris and with non-kinematic bodies. Otherwise chunk-on-chunk contacts leave decals hanging in mid-air.
- A wound "leak" should be a few slow drops a second with full gravity, not the pulsing stump spurt: at ~70 particles/s a spurt reads as a red cloud.
- Driving play mode from an editor CLI or eval: the editor may barely tick unless `Application.runInBackground = true`. Without it, screenshots freeze particles mid-air.

## Cost
For a model of about 4,000 triangles, the first spawn takes about 11 ms (the map is built), and later spawns about 3 ms (hitboxes and joints).
