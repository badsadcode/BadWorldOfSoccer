# Bad World of Soccer

**Top-down 3D arcade football. One stick, one button, too much aftertouch.**
*Bad Ideas Works: where bad ideas receive suspiciously serious engineering.*

This is the browser prototype of the match engine: fast top-down football with a ball that sticks
to your feet, one-button passing and shooting, and aftertouch to bend the ball after you've hit it.
Players are placeholder capsules for now. They'll become procedurally generated
[BadCharacters](https://github.com/badsadcode/BadCharacters) footballers, and the final game moves to
Godot.

```bash
npm install
npm run dev      # play at http://localhost:5173
npm test         # physics, rules, restarts, controls, a full CPU v CPU match
npm run build    # type-check + production build into dist/
npm run stats -- 10      # 10 headless CPU v CPU matches, with stats: the tuning bench
npx tsx tools/setpieces.ts 200  # how often CPU penalties and free kicks go in
```

## Controls

| | |
|---|---|
| Arrows / WASD / left stick | run. With the ball, it stays at your feet |
| Tap fire (Space, K, gamepad A) | pass in the direction you're pushing, to whoever is there |
| Hold fire | shoot. The longer you hold, the harder (watch the bar) |
| Right after a shot or big kick | push **sideways** to curl it, **back** to lift it, **forward** to keep it low |
| Fire without the ball | slide tackle |
| Shift / L / gamepad B or RB | switch to the teammate who'll reach the ball first (auto-select carries on without it) |
| Z · P · M | zoom out · pause · mute |

Goal kicks and the ball in your keeper's hands are yours too: tap to throw or pass, hold to boot it
(the longer, the further). Saves are the computer's job.

You control the player nearest the ball, or the one a pass is going to; leave the stick alone
and a pass receiver runs to meet the ball by himself. URL options: `?seed=123` (replay a match), `?half=60` (real seconds per half,
default 150), `?watch` (CPU v CPU straight away).

## How it's built

```
src/sim/     the match: pure TypeScript, no three.js, no DOM. Deterministic for a seed.
  vec.ts        tiny vector helpers (sim axes: x along the pitch, y across, z up, metres)
  constants.ts  every tunable number: pitch, ball, players, keepers, kicks, match length
  ball.ts       flight, drag, bounces, rolling, curl, posts/crossbar/net; exact pass weighting
  kicks.ts      kick maths: ground passes, lofted balls, shots, throws, pass target choice
  player.ts     a player's body: movement, facing, states (run/slide/down/dive/celebrate)
  team.ts       teams, the 4-4-2, kits, the two (fictional) squads
  match.ts      the referee and the physics of possession: control, tackles, keeper saves,
                headers, aftertouch, goals, throw-ins, corners, goal kicks, halves, the clock
  ai.ts         the computer: team shape, jockeying and lunging, carrier decisions (shoot,
                through ball, cross, pass, dribble into space), keepers
src/render/  three.js view (stadium, players, ball, camera), HUD, synthesised sound
src/input/   keyboard + gamepad → { move, fire }
tools/stats.ts  headless match statistics
tools/setpieces.ts  penalty and free-kick conversion bench
docs/        ANIMATIONS.md (the clip brief for BadCharacters), PLAN.md (the roadmap)
```

The rule that matters: **`src/sim` never imports from `src/render`.** The simulation is the game;
the renderer only looks at it. That's what makes the Godot port a translation job, and what lets
the tests and the stats bench play whole matches in a second.

## Status (honest version)

| Area | State |
|---|---|
| Ball physics: drag, bounce, roll, curl, woodwork, nets | ✅ tested |
| Dribbling, passing (ground, lofted, through balls), shooting, aftertouch, headers, slide tackles | ✅ working; aftertouch and shooting tested |
| Keepers: positioning, dives, catches, parries, distribution | ✅ working |
| Goals, throw-ins, corners, goal kicks, kickoffs, half time, full time | ✅ tested |
| CPU opposition | ✅ plays real football: about 10 shots and 1 goal per CPU v CPU match. Tuned by numbers, not yet by feel |
| Fouls (slides that take the man first, or come from behind), free kicks with walls, penalties | ✅ |
| Offside, cards, advantage | ❌ not yet |
| Substitutions, injuries, stamina, weather, referees with opinions | ❌ |
| BadCharacters players and football animations | 🗓 next: see [docs/ANIMATIONS.md](docs/ANIMATIONS.md) |
| Career mode, leagues, transfers | 🗓 later |
| Godot port | 🗓 once the match is fun |

The teams, players and everything else are fictional. Resemblance to any real footballer, living,
retired or Sunday league, is a coincidence and probably an insult to them.
