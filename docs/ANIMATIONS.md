# Football animations: what Bad World of Soccer needs from BadCharacters

*A brief for the session adding a football clip set to BadCharacters. Written by the match-engine
side, so the clips fit the engine first time.*

## How the engine uses characters

- Top-down 3D camera, about 65° down, players roughly 40–60 px tall on screen. Read the pose from
  above: big, clear limb shapes beat subtle detail. Exaggerate a little.
- The engine moves every player itself (position, facing, speed come from the simulation). **All
  clips are in place**, following the existing RIG.md contract: `Root` never animated, `Hips` may
  move up/down (and lean), nothing travels sideways or forwards. That includes slides and keeper
  dives: the engine slides the body across the grass; the clip only supplies the pose.
- Rig, axes, units: exactly as `docs/RIG.md` in BadCharacters (+Z forward, metres, Unity
  `HumanBodyBones` names). No new bones needed. The ball is not part of the character: the engine
  owns it.
- Godot is the final engine, a three.js prototype comes first. Both read the GLB.

## Metadata per clip (in the clip's `extras`)

| Key | Meaning | Needed for |
|---|---|---|
| `loop` | true / false | all |
| `speed` | the ground speed (m/s) a locomotion cycle is authored for; the engine plays it at `actualSpeed / speed` | locomotion |
| `contact` | seconds from the start to the moment the foot / head / hands meet the ball | every ball clip |
| `foot` | `"right"` or `"left"`: which foot strikes | kicks |

## The clips

Right-footed is the default. Names follow BadCharacters' PascalCase. ⭐ = needed for the first
playable version; the rest can follow.

### Moving

| Clip | Loop | Notes |
|---|---|---|
| ⭐ `FootballIdle` | ✅ | ready stance: knees soft, weight on the balls of the feet, small bounce, looks around. ~2 s |
| ⭐ `FootballJog` | ✅ | `speed` ≈ 3.5. Arms low and relaxed |
| ⭐ `FootballRun` | ✅ | `speed` ≈ 6. Forward lean, arms pumping |
| ⭐ `FootballSprint` | ✅ | `speed` ≈ 8. Strong lean, high knees, big arm drive |
| ⭐ `Dribble` | ✅ | `speed` ≈ 6. A run with short strides and a small touch of the right foot once per cycle (`contact` = the touch). Head slightly down |
| `Jockey` | ✅ | defending: side-on, low, small shuffles backwards, arms out for balance. Played while a defender holds off a carrier |
| `TurnWithBall` | ❌ | quick drag-back and turn, 0.4 s (the engine turns the body; the clip sells it) |

### On the ball

The engine kicks the ball **the moment** the player releases fire. So contact must come early,
or come from a wind-up the player is already in:

| Clip | Loop | `contact` | Notes |
|---|---|---|---|
| ⭐ `Pass` | ❌ | ≤ 0.10 s | side-foot pass, inside of the right foot, short backswing. 0.4 s total |
| ⭐ `ShootWindup` | ✅ (hold) | none | shot charging: plant foot down, kicking leg drawn back, arms wide. Held for as long as fire is held (up to 0.65 s); a gentle quiver is nice |
| ⭐ `Shoot` | ❌ | ≤ 0.08 s | starts **from the `ShootWindup` pose**: laces strike, big follow-through, the kicking leg finishes high, hop on the standing foot. 0.6 s |
| `LobPass` | ❌ | ≤ 0.10 s | lofted pass / cross: lean back, scoop under the ball, high finish. 0.5 s |
| ⭐ `Header` | ❌ | 0.30 s | jumping header: crouch, jump (hips rise, ~0.4 m), neck snaps forward at the top, land. 0.8 s |
| `HeaderStanding` | ❌ | 0.12 s | flick-on without jumping. 0.4 s |
| `ChestControl` | ❌ | 0.15 s | ball onto the chest, lean back, arms out. 0.5 s |
| ⭐ `ThrowInHold` | ✅ | none | both hands holding the ball behind the head, feet together, waiting |
| ⭐ `ThrowIn` | ❌ | 0.20 s | from `ThrowInHold`: arch back, throw with both hands over the head, both feet stay on the ground (rules!). 0.6 s |

### Tackles and falls

| Clip | Loop | Notes |
|---|---|---|
| ⭐ `SlideTackle` | ❌ | 0.55 s: drop onto the hip, leading leg out straight along the ground, other leg bent under, one arm back for balance. Ends lying on the side. The engine slides the body forwards about 4 m during this |
| ⭐ `SlideGetUp` | ❌ | 0.45 s: from the end pose of `SlideTackle` back to standing |
| ⭐ `KnockedDown` | ❌ | 0.4 s: legs taken away, falls forwards onto the front. A little theatrical is fine (it's football) |
| ⭐ `GetUpFront` | ❌ | 0.6 s: from lying on the front to standing |

### Goalkeeper

| Clip | Loop | Notes |
|---|---|---|
| ⭐ `KeeperReady` | ✅ | crouched set position, hands out at waist height, palms forward, bouncing |
| `KeeperShuffle` | ✅ | side steps (the engine moves the body; it's the same clip either way, played by speed) |
| ⭐ `KeeperDiveLeft`, `KeeperDiveRight` | ❌ | 0.55 s: push off one foot, body goes horizontal at about 0.5–0.8 m height, both arms reaching past the head. The engine moves the body sideways; the clip only rolls it and lifts the hips. Ends lying on the side |
| ⭐ `KeeperDiveGetUp` | ❌ | 0.7 s: from lying on the side back to `KeeperReady` |
| ⭐ `KeeperCatch` | ❌ | `contact` 0.05 s: hands together, ball pulled into the chest, 0.4 s |
| ⭐ `KeeperHold` | ✅ | standing, ball held against the chest in both arms |
| `KeeperThrow` | ❌ | `contact` (release) 0.30 s: overarm throw, 0.6 s |
| `KeeperPunt` | ❌ | `contact` 0.35 s: drop the ball and volley it upfield, 0.7 s |

### After a goal

| Clip | Loop | Notes |
|---|---|---|
| ⭐ `CelebrateRun` | ✅ | aeroplane: arms out wide, banking, running (`speed` ≈ 6) |
| ⭐ `CelebrateJump` | ✅ | jumping fist pumps on the spot |
| `CelebrateKneeSlide` | ❌ | drop to the knees, arms up, lean back, 1.2 s (the engine slides the body) |
| `CelebrateSilly` | ✅ | something only Bad Ideas Works would ship. Noor's department |
| ⭐ `Dejected` | ✅ | the team that conceded: hands on the head, or on the hips, looking at the grass |

## How the engine picks a clip

For the record, so names and timings make sense:

| Simulation state | Clip |
|---|---|
| running, speed < 0.3 m/s | `FootballIdle` (keeper: `KeeperReady`) |
| running, < 4.5 / < 7 / faster | `FootballJog` / `FootballRun` / `FootballSprint` (blend by speed) |
| running with the ball | `Dribble` |
| defending a carrier within 3 m | `Jockey` |
| fire held with the ball | `ShootWindup` |
| kicked in the last moment | `Pass`, `LobPass`, `Shoot`, `Header`, `ThrowIn` (by kick kind) |
| `slide` | `SlideTackle`, then `SlideGetUp` |
| `down` (knocked over) | `KnockedDown`, then `GetUpFront` |
| `dive` | `KeeperDiveLeft` / `KeeperDiveRight` (by dive direction relative to facing), then `KeeperDiveGetUp` |
| keeper holding the ball | `KeeperHold` |
| waiting to take a throw-in | `ThrowInHold` |
| `celebrate` (scorer) | `CelebrateRun`; teammates: `CelebrateJump` |
| goal conceded | `Dejected` |

## Football kits (separate request, later)

The players will also need: a short-sleeved shirt (team colour, optional stripes/hoops, a **number
on the back** as a texture parameter), shorts, long socks over shin pads, boots, and keeper gloves
plus a long-sleeved keeper jersey. The engine will want to set the colours and the number per
player at load time. Not needed for the first clips: the prototype paints the kits itself.
