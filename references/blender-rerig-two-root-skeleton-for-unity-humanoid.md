---
id: blender-rerig-two-root-skeleton-for-unity-humanoid
type: reference
title: "Blender: fix a two-root skeleton so Unity Humanoid can map it"
summary: "Hobby asset rigs often have a separate root bone for the spine chain and another for the pelvis or leg chain, plus generic names like Bone.0xx. Unity Humanoid needs one Hips above both. You can fix this headless in Blender: reparent, rename to Mixamo names, then re-export with add_leaf_bones=False."
tags:
  - blender
  - unity
  - humanoid
  - rigging
  - fbx
  - mixamo
embedding_version: 1
---

# Blender: fix a two-root skeleton so Unity Humanoid can map it

**Symptom.** A rigged FBX from an asset site has bones called `Bone`, `Bone.001` and so on, and **two root bones**. One starts at the waist and goes up through the spine, neck, head and arms. The other starts at the same point and goes down to a pelvis, then the legs. Unity's Humanoid setup needs a single `Hips` bone that is an ancestor of the spine and both upper legs. Its auto-mapper also cannot guess generic names.

**Fix, run headless** (`blender -b --factory-startup --python-exit-code 1 --python fix.py -- in.fbx out.fbx`):

```python
bpy.ops.import_scene.fbx(filepath=src)
arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='EDIT')
eb = arm.data.edit_bones
for b in [b for b in eb if b.name.endswith("_end")]: eb.remove(b)   # leaf helpers from the last export
eb["<spine root>"].use_connect = False
eb["<spine root>"].parent = eb["<pelvis root>"]                    # pelvis root becomes Hips
bpy.ops.object.mode_set(mode='OBJECT')
for old, new in RENAME.items():
    arm.data.bones[old].name = new        # renames the matching vertex groups too, so weights survive
bpy.ops.export_scene.fbx(filepath=dst, object_types={'ARMATURE','MESH'},
    apply_scale_options='FBX_SCALE_ALL', axis_forward='-Z', axis_up='Y',
    add_leaf_bones=False, bake_anim=False)
```

**Notes**
- Use Mixamo names (`Hips`, `Spine`, `Neck`, `Head`, `LeftShoulder`, `LeftArm`, `LeftForeArm`, `LeftHand`, `LeftUpLeg`, `LeftLeg`, `LeftFoot`, `LeftToeBase`). Unity's auto-mapper recognises them, and Mixamo clips retarget with no manual mapping.
- An extra bone between Hips and the upper leg (a "hip joint" link) is fine. Humanoid lets unmapped bones sit between mapped ones.
- **Work out left and right from positions, not names.** Dump each bone's head and tail in world space first. If the model faces -Y in Blender, its right side is -X.
- A bone's direction doesn't matter to Humanoid. A pelvis bone pointing down works as Hips.
- `add_leaf_bones=False` stops the export adding another set of `_end` bones.
- Check the result by re-importing the output and printing the hierarchy before you open Unity.
- Keep the untouched original elsewhere. Asset licences that forbid redistribution usually allow modification for use in your own project, but check.
