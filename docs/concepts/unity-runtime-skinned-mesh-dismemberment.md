---
id: unity-runtime-skinned-mesh-dismemberment
type: concept
title: Runtime dismemberment of any Unity Humanoid skinned mesh
summary: "Segment map from skin weights + connected pieces, mesh cutting along chunk planes with interpolated bone weights, index-buffer hiding, BakeMesh severed pieces, runtime ragdoll hitboxes; URP back-face interior gotcha."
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

## Runtime
- **Hide a segment or chunk:** on the first wound, copy the mesh per enemy, then `SetTriangles` with only the kept triangles. Animation is unaffected.
- **Severed piece:** `BakeMesh` the renderers and keep the removed triangles. Convert to world space with `skin.transform.localToWorldMatrix`, then into the joint's frame. Add a Rigidbody and a BoxCollider from the bounds.
- **Hitboxes:** put a collider on a child of each joint bone, rotated so `FromToRotation(up, axis)`. Add a kinematic Rigidbody and a CharacterJoint to the parent segment. On death, set `isKinematic = false` and disable the Animator.
- The FBX import needs **Read/Write enabled**.

## Gotcha: the "interior" through a hole renders pale grey in URP
- Drawing the same triangles again with a material set to Cull Front shows the inside of a hole, but a **Lit** material there picks up grazing sky reflections: back faces keep their outward normals. Use **URP Unlit** with `_Cull = 1` (Front) and a dark colour.
- When flashing a hit colour with a `MaterialPropertyBlock`, use the per-material-index overload `SetPropertyBlock(block, 0)`, so the interior material keeps its own colour.

## Cost
For a model of about 4,000 triangles, the first spawn takes about 11 ms (the map is built), and later spawns about 3 ms (hitboxes and joints).
