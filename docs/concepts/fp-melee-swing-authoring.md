---
id: fp-melee-swing-authoring
type: concept
title: Authoring weighty first-person melee swings from keyframes
summary: "Describe swing keys as handle direction plus swing axis so the blade always faces the direction of travel. Weight comes from timing (about 80% wind-up, 5% strike, 15% follow-through) with per-segment easing, plus a spring-back view punch rather than permanent recoil."
tags:
  - gamedev
  - animation
  - melee
  - first-person
  - game-feel
  - unity
status: active
embedding_version: 1
---

# Authoring weighty first-person melee swings from keyframes

Companion to [[unity-first-person-controller-cinemachine3-viewmodel]].

## Describe orientation as handle + swing axis, not Euler angles

For an axe, sword or bat, the readable quantities are **where the handle points** (hand to head, `h`) and **what the swing rotates about** (`ω`). The edge must face the direction of travel, which is `blade = ω × h`. The weapon rotation in eye space is then `LookRotation(blade, h)`, given that the weapon's local forward is its edge and local up is its handle.
- Overhead chop (up → forward → down): `ω = +X` (eye right), so `blade = (0, -h.z, h.y)`.
- Right-to-left horizontal sweep: `ω = -Y`. Tilt ω slightly for a diagonal cut.

Euler keys for big arcs are hard to reason about and often leave the blade facing sideways mid-swing. This representation can't.

## Keep the arc going the long way round

Slerp takes the shortest path. A wind-up (handle up-back) to contact (handle forward-down) is about 160°, so add a **mid-strike key** (handle straight up) to force the arc over the top instead of under.

## Weight is timing plus easing

A good split is about **80% wind-up, 5% strike, 15% follow-through**, e.g. 0.8 s / 0.05 s / 0.15 s, then a ~0.15 s blend back to idle. Give each segment its own ease (applied to the segment arriving at a key):
- Lift: smoothstep.
- Into the top of the wind-up: **ease-out** (decelerate), then a slow **creep** key near the peak so the hold isn't frozen. This reads as tension.
- Strike: **linear** through the mid key and the contact key (top speed for 2–3 frames at 60 fps).
- Follow-through: cubic **ease-out**.

Put the gameplay hit exactly at the contact key's time and the cooldown at the clip length. Generate both from the same constants so they can't drift.

Keep the weapon partly on screen at the wind-up peak (fist plus part of the handle). Pulling it fully off screen makes the anticipation invisible, and the swing then reads as "nothing, then a blur".

## View punch, not recoil, for melee

Recoil that permanently moves the aim is wrong for melee. Use a **critically damped spring** on the camera's local rotation:
- Update: `v += (-w²·x - 2w·v)·dt; x += v·dt`.
- Apply as `Euler(pitch) * Euler(x)`.
- To hit a desired peak offset `p`, add an impulse `v += p · w · e`, because a critically damped spring's peak displacement is `v/(w·e)`.

Fire a small lean partway through the wind-up and a bigger punch on the strike, in the swing's direction (pitch down for a chop, yaw for a sweep). Scale it up about 1.5x when the blade actually connects.

## Alternating attacks

Use an int animator parameter (`SwingIndex`) plus one trigger. Each attack state gets an AnyState transition with `If trigger` and `Equals index`. The weapon component owns the alternation counter and per-attack data (hit time, radius — wider for sweeps — and punch), and returns the index it started, so animation and hit logic can't disagree.
