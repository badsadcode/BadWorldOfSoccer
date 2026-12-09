# Bad World of Soccer: the plan

*For Tom, Noor, and whichever AI inherits this mess.*

## The game

Top-down 3D arcade football in the classic style (fast, one button, aftertouch, a huge career
mode), made entirely of our own work: own code, own art (BadCharacters), own fictional world.
"Bad" is the brand, not the quality bar.

## Why the prototype is in the browser

- Quick to iterate and share: anyone can play a build from a link.
- Same language as BadCharacters, so its generator can run in the page.
- The simulation is engine-free TypeScript. Porting to Godot (GDScript or C#) is translating
  `src/sim`, which has no dependencies, and rewriting the thin view on top.

## Phases

### 1. Match engine ✅ (this version)
Ball physics, controls, possession, tackles, keepers, restarts, halves, a CPU that plays
football. Capsule players, procedural stadium, synthesised sound. Tests + a stats bench.

### 2. Feel
Play it a lot and tune by hand: speeds, control radius, shot power, aftertouch strength, keeper
quality, the camera. Everything is in `src/sim/constants.ts`. Things that are likely to come up:
- ~~Fouls and free kicks (slides from behind), penalties~~ done. Cards, offside, advantage next.
- Offside (the forwards currently hang on the last defender's shoulder, which suits it).
- A second human (local two-player), gamepad polish.
- Smoother rendering at high refresh rates (interpolate between simulation steps).
- CPU difficulty levels (the skills already scale everything).

### 3. BadCharacters footballers
The clip set in [ANIMATIONS.md](ANIMATIONS.md) lands in BadCharacters (another session is on it).
Then: generate each squad from seeds, load the GLBs, map simulation states to clips, team kits.

### 4. Godot
Port `src/sim` to Godot, build the view with the real characters, keep the TypeScript version as
the test oracle (same seed + inputs → same match) until the port matches it.

### 5. The "World" part
Leagues, cups, seasons, transfers, a large database of fictional clubs and procedurally generated
players (names, faces, skills from seeds). Plus whatever bad ideas Noor has by then.

## Ideas jar (Noor-approved, Sage-feared)
- Referees with personalities and grudges.
- Weather that actually matters: mud, wind for aftertouch, snow (orange ball).
- A transfer market run by chaotic AI agents.
