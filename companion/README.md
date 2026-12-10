# Nadia+ companion

A second app, `nlt.media.treasure.plus` ("Nadia+"), that runs the installed
Treasure of Nadia **straight from the game's own APK** and adds an in-game
companion:

- **Quest**: the current objective (read live from the game's own hint system),
  where it leads, and three ways to finish it:
  - **Do it for me** plays it out at normal speed: travels there, talks to people,
    uses items, answers menus, plays the scenes with text advancing by itself, and
    stops when the objective is done.
  - **Show the way** walks you there through real doors and map exits, then hands
    back control.
  - **Skip it** does the same with dialogue skipped, the game clock sped up and
    sound muted.
- **Hints**: **Give me a hint** says the next step in plain words ("Use the Philweed
  on the container", "Talk to Clare"): where it is, the item to use (✓ in your bag or
  ✗ with where to get it), the answer to pick, and what comes after. A gold arrow marks
  the spot on the map. In another area it points at the door that leads there, and
  off screen it points from the edge. If you keep trying a door or object that still
  needs something, **Stuck? Tap to see what this needs** explains exactly that thing,
  or says it opens later in the story and points you to your real next step.
- **Items**: money, every item's count, and the repo's `patches/*.json` as presets.
- **Saves**: back up or restore every slot as one file (no adb), load or save slots,
  and undo points taken automatically before every autopilot run or preset.
- **Tools**: autopilot options and a switch/variable editor.

The original game app is never modified, and both apps can stay installed. Nadia+
keeps its own saves. It contains no game files and does nothing without the
original installed.

## Build

```powershell
pwsh -File companion\build.ps1 -Install       # pulls the game APK via adb if needed
```

Requirements: JDK 21, Android SDK (build-tools 36, platform 34) at `C:\android_sdk`,
Node 18+, Python 3. No Gradle.

## Bring your progress over from the original app

Nadia+ can't read the original app's storage. Use the adb pipeline once:

```bash
python abctl.py fetch      # confirm the backup on the phone
python abctl.py saves      # -> work/nlt.media.treasure/fetch_*/nadia-plus-saves.json
```

Copy `nadia-plus-saves.json` to the phone, then in Nadia+: **Saves → Restore from a file**.

## How the autopilot works

```
analyzer/  build time: game data -> dist/questgraph.json
  event-walker.js   branch path to every command; game-data copies rewritten
                    into what they test (player position, item count, map)
  build-graph.js    index of who changes what (switches, variables, items,
                    self switches, transfers, common event calls)
plugin/src/core/  pure, tested offline (companion/test)
  objective.js      reads the hint ladder: current step and its goal
  describe.js       plain-words steps and requirements for hints
  planner.js        goal regression: which event achieves the goal, what that
                    event needs (page conditions, branch conditions, a caller,
                    item prompts, a tile to stand on, a crafting recipe), recursively
plugin/src/runtime/  in game
  autopilot.js      closed loop: plan, travel, approach, run, settle, re-plan;
                    avoids events that don't make progress; stops when the goal holds
  hint.js           hints from the plan: next step, what a thing needs, stuck detection
  marker.js         the arrow and ring drawn on the map
  router.js         routes between maps through usable doors (autopilot and hints)
  gamedata.js       names and menu labels from the game's data, shared
  walker.js         walks to an event like a d-pad player; routes around steps that
                    fail when tried, and fails with a reason instead of retrying forever
  hooks.js          menu answers, item prompts, auto-advancing text, game speed,
                    walking input, pause; all inert while the autopilot is idle
  solid.js          undoes a "Through ON" a cut-short cutscene left on the hero
  log.js, trace.js  the debug log (below) and read-only tracing of the engine
  patch.js          the one helper every engine hook is built with
android/          WebView shell serving the game out of its APK (with video Range support)
```

Shortcuts: when no event can achieve a step (a fishing mini-game, for one),
**Do it for me** and **Skip it** set the result directly and say so, unless you turn
that off in Tools. **Show the way** never takes shortcuts.

Coverage, from a mid-game save: `node companion/test/simulate.js` walks the rest of
the story with the planner; 358 of 361 objectives complete through the game's own
events.

## The hero walks through walls

Cutscenes turn the hero's *Through* on with a move route and off again later. If a
scene is cut short (warped past, skipped, stopped), the hero stays in Through, and
the flag is saved with the game. A ghosting hero never bumps into doors, so doors and
people need repeated taps. Nadia+ turns Through off again once the game is idle (no
event, message or scripted move running). The setting is **Tools → Keep the hero solid**, on by default.
Every Through change is logged along with the event that made it.

## Debug log

Everything the companion decides (plans, phases, walks, bumps, warps, shortcuts,
menu answers) and everything the game does that matters (transfers, map loads,
events, saves, Through changes) is logged. Every warning and error carries the
game state at that moment. Uncaught errors, failed promises and the engine's own
error screen are logged too. Identical entries in a row fold into one with a count.

- On the phone: **Tools → Debug log** lists recent problems; **Save log** writes the whole log as a file.
- From a PC: `node companion/tools/pull-log.js [--logcat]` → `work/logs/`. If the app
  is not running, it takes the logcat dump instead.
- Live: `adb logcat -s NadiaConsole` (every entry carries an `[NP]` prefix; switch
  **Verbose** off to drop the step-by-step detail).
- The previous session's log is kept, so a crash can be read after a restart.
- In code: `log.scope('area').info/warn/error(msg, data)`, `log.guard(...)` around
  risky calls, `log.traceCalls(area, module, [names])` to trace a module's API, and one
  line in `trace.js` to trace another engine method.

## Tests

```bash
node companion/test/walker.test.js     # walking, bumping, giving up, the solid guard (offline)
node companion/test/log.test.js        # debug log
node companion/test/describe.test.js   # hint wording
node companion/test/hint-cli.js $D companion/dist/questgraph.json saves.json "RPG File2" [--all]   # hints for a save
D=work/apk/x/assets/data
node companion/test/plan-cli.js $D companion/dist/questgraph.json saves.json "RPG File2"   # current plan
node companion/test/simulate.js $D companion/dist/questgraph.json saves.json "RPG File2"   # coverage
```

`companion/android/test/cdp-eval.js` evaluates JS inside the running app over
DevTools (built on `companion/tools/devtools.js`) (`adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>`).
