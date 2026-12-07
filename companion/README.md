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
  planner.js        goal regression: which event achieves the goal, what that
                    event needs (page conditions, branch conditions, a caller,
                    item prompts, a tile to stand on, a crafting recipe), recursively
plugin/src/runtime/  in game
  autopilot.js      closed loop: plan, travel, approach, run, settle, re-plan;
                    avoids events that don't make progress; stops when the goal holds
  hooks.js          menu answers, item prompts, auto-advancing text, game speed,
                    walking input, pause; all inert while the autopilot is idle
android/          WebView shell serving the game out of its APK (with video Range support)
```

Shortcuts: when no event can achieve a step (a fishing mini-game, for one),
**Do it for me** and **Skip it** set the result directly and say so, unless you turn
that off in Tools. **Show the way** never takes shortcuts.

Coverage, from a mid-game save: `node companion/test/simulate.js` walks the rest of
the story with the planner; 358 of 361 objectives complete through the game's own
events.

## Tests

```bash
D=work/apk/x/assets/data
node companion/test/plan-cli.js $D companion/dist/questgraph.json saves.json "RPG File2"   # current plan
node companion/test/simulate.js $D companion/dist/questgraph.json saves.json "RPG File2"   # coverage
```

`companion/android/test/cdp-eval.js` evaluates JS inside the running app over
DevTools (`adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>`).
