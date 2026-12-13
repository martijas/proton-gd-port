# Physics Probe

For Geometry Dash 2.209 (`mod.json` names the exact build, 2.2091, because
Geode only loads a mod built for the running build).

Records Geometry Dash's player physics, step by step, for the browser port's
physics tests. It does nothing unless its save folder holds a `cases.json`
(written by the port's `npm run physics:cases`); then, on reaching the main
menu, it plays each case in an editor playtest at exactly one physics step
per frame, records the player every step, writes the results next to the
cases, and quits without saving the game.
