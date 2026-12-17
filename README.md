# agent-neuron demos

<img src="assets/brand/icon-256.png" width="92" align="right" alt="agent-neuron-demos's mark: three neon-green neurons wired in a triangle with a cyan signal between them, on black">

Demos of [agent-neuron](https://github.com/overfocus/agent-neuron)'s **decision
surface**: agents do the work, the network file holds the team's rules, and
people decide on the engine's desk, each with their own link, with every
answer recorded with who and why. Watch any of them in 3D with
[agent-neuron-viz](https://github.com/overfocus/agent-neuron-viz).

**Try it in one line** (needs Node 22, git and [Rust](https://rustup.rs); run it in an empty folder):

```sh
git clone https://github.com/overfocus/agent-neuron-demos && cd agent-neuron-demos && npm run setup && npm run watch colony
```

`setup` fetches the engine and the 3D viewer next to this repo and builds
them; `watch` starts the viewer, opens a page with the network in 3D and
every person's desk, and runs the demo. Swap `colony` for `quorum`,
`backlog`, `spend`, `refunds`, `companies`, `oncall`, `feed` or `swarm`. More in
[GETTING-STARTED.md](GETTING-STARTED.md), with a shot list per demo for
recording them.

Everything here is invented: the people (Ada, Lin, Sam, Kit), the harbour
booking app, the patches, the refunds. The agents are small scripts that
return canned work. The decisions about that work are real: they are made on
the engine's desk, checked against the run's grants, and recorded on its
stderr and in its trace.

## The demos

| Demo | What it shows |
|---|---|
| `quorum` | Two agent branches in a scratch git repo. Both reviewers choose on the desk; a threshold-2 join hears them together; the lead's gate drives a real `git merge` (an effect). A reviewer who tries to answer the lead's gate is refused. `--tie`: a split goes to the lead, whose No merges nothing. |
| `backlog` | A week for a team of three: **15 bugs, 5 requirements, 2 architecture changes**. The house rules are a data file, not prompt context: clean fixes land on their own; a dependency nobody chose (a lock-in) or a second config system (slop) goes to the lead with the findings. Requirements need both ICs to accept the agent's acceptance criteria. Architecture changes get both ICs' advice, the lead's call, and a written decision record either way. A P4 bug runs on a lowered budget and its fix is refused. |
| `spend` | An agent and a critic in a loop, under a credit ceiling per task. The spend report goes to the manager on the desk; the answer becomes a `policy.json` diff, and round 2 runs under the new ceiling. |
| `refunds` | Paying is an effect. Large refunds wait for a person. A resubmitted request mid-payment does not cut the payment; its answer is recorded but not forwarded, and the duplicate returns the first payment's result. A payment that crashes after the money moved is `unknown`, and a reconcile run asks the ledger. |
| `oncall` | A decision that goes stale before it is made: a newer alert for the same service withdraws the waiting ask from the desk, the late answer is refused, and the new ask takes its place. |
| `companies` | Four engines playing two companies: our quay office's run, the pilot office's whole team behind one wrapper (their own engine), the pilot office's dispatch desk (their second engine, where our hire is placed and committed as an effect), and the chart room (their supplier, one node of their graph). The hire crosses two company boundaries and comes back composed with every mark; Kit decides on our desk, which the partners never see. The house rules never name a company - the run's peers file is the whole deployment. On ARR-2 the dispatch desk goes dark mid-hire: an effect that started and does not resolve is unknown, never guessed, never retried; their team answers anyway with their own desk dark, our ledger keeps every arrival, and Kit holds. Take two: no peers file at all - the same house rules rebuild in-house and both vessels clear. |
| `colony` | *n* ants, food and a nest, with no one in charge. Each ant is its own long-lived neuron with its own response threshold; it forages when the colony is hungry enough for it. The trail is the engine's: the network file's `ground` has the nest lay pheromone per delivery, the engine evaporates it, and every return that names no `to` is routed by its draw - the strong trail, or the base mass's leak to a nearest ant. The nest answers every arrival to every ant (the colony's drumbeat), and an idle recruited ant takes the trip at once. The network file places every neuron (`at`), so the view is a map, and the ants walk it. The nearest food runs out and a new patch appears on the other side; seeded drop sites surface part-way under `--seed` (default 11: same seed, same take; 0: a fresh map every run). |
| `feed` | One board, *n* identical agents, and a feed for each. Broadcast against a scored feed on the same posts: in broadcast the board's answer names no `to` and every agent sees every post; in the feed it names the *k* agents with the best record on the post's topic, plus one at random. Every agent is the same program, one long-lived process with its own notebook, and takes a post up more readily the more it has done that topic before. At 24 agents and 240 posts the feed shows each agent 40 posts instead of 240, the same post is taken up twice or more 431 times instead of 2,163, 2% of posts go untaken, and 7 of the 8 topics grow a specialist (1 in broadcast) (agent-neuron decision 0028). At 120 agents broadcast shows 36,000 posts in about 3 seconds. In agent-neuron-viz (`?attach`) it is drawn as a swarm: posts as particles in their topic's colour, specialists drifting into clusters. |
| `swarm` | *n* drones flying a show of 3D formations (wall, sphere, helix, wave, ring, chevron, `text=WORDS`, land, or your own slots in a JSON file), each drone with a heading and a light. Each drone is an `http` neuron of its own and decides its own flight: to its slot, turning to its heading, tilting as a quadcopter does, keeping 3 m clear. A `world` serve neuron keeps where every drone is (the shared spatial state the engine does not have); a `camera` neuron is a camera drone flying each formation's shot (audience, side, top, orbit, follow, flyby). `--live` serves the 3D view as it flies; `--direct` makes it yours to fly: a live run (`--inputs -`) where each formation you pick on the page is planned by the world from wherever the drones are, mid-flight too; `runs/swarm/player.html` replays it, through the camera drone or an orbit camera. `--export <name>` writes `runs/swarm-export/<name>/` for a host page to show (see "Exporting a swarm run"). The drones' answers to a tick come back to the world as one call (`gather`, agent-neuron v0.13.0 or later, decision 0031): 1,233 drones at 5 ticks a second report every tick, none late, with about one world call a tick instead of 1,234. The drones are one entry with `count` and two `group` links (agent-neuron v0.14.0 or later), not 1,233 entries and 2,466 links. Three ways to run the drones, flown the same (`--drones-as`, `--peers`): `http` (default), each drone a URL on a radio host; `serve`, every drone served by one shared `serve` program (`drone.neuron.json`, `share: true`, agent-neuron v0.15 or later: one process, each drone's memory kept by the line's `as`); and `serve --peers n`, the drones in `n` ranges placed on `n` loopback `neuron-engine peer --serve` workers this demo starts and stops (agent-neuron decision 0032: one process and one connection a peer). |

## Run them

You need Node 22 and the [agent-neuron](https://github.com/overfocus/agent-neuron)
checkout next to this one (or `AGENT_NEURON_ROOT`). The engine is built with
`cargo` the first time, so you also need a Rust toolchain.

`ENGINE` names the agent-neuron commit these demos' tests last passed on. It is
a record, not a requirement: the demos run on whatever the checkout builds.
`npm run doctor` shows it beside the engine in use, and `npm run pin` builds
the engine, runs `npm test` and records the commit when that passes.

```sh
git clone https://github.com/overfocus/agent-neuron
git clone https://github.com/overfocus/agent-neuron-demos
cd agent-neuron-demos

npm run demo                          # the list
npm run demo quorum                   # prints a desk link per person: open them, decide
npm run demo quorum -- --headless     # the invented people answer through the same desk API
npm run demo backlog -- --headless
npm run demo colony -- --ants 40 --seconds 60
npm run demo feed                     # broadcast, then the feed: 24 agents, 240 posts, the table at the end
npm run demo feed -- --agents 100 --posts 400 --mode feed
npm run demo swarm                    # 50 drones, the built-in show, the table and runs/swarm/player.html
npm run demo swarm -- --drones 1233 --program "sphere,helix,text=KFTCDA.COM@orbit,land" --live
npm run demo swarm -- --drones 1000 --drones-as serve              # the drones as one shared serve program, not http
npm run demo swarm -- --drones 1000 --drones-as serve --peers 4    # and spread over 4 loopback peers (needs --drones-as serve)
npm run demo swarm -- --drones 1233 --direct        # pick the formations yourself, on the page it prints
npm run demo swarm -- --drones 1233 --program "sphere,helix,text=KFTCDA.COM@orbit,land" --export kftcda   # and write runs/swarm-export/kftcda/
npm run demo swarm -- --export-only kftcda   # export the last run (runs/swarm/) again, under another name or setting
npm run demo swarm -- --export-refresh kftcda  # an export again without its run: only the player and the hint are rewritten
npm run demo backlog -- --headless --pace 3   # watchable speed, for recording
npm run stage                         # one page to record from: the 3D view and every desk
npm test                              # every demo headless, its outcome asserted
```

Each run writes its trace, its stream and its stderr under `runs/<demo>/`.

### Exporting a swarm run

`--export <name>` (after the run) or `--export-only <name>` (the last run in
`runs/swarm/`) writes `runs/swarm-export/<name>/`: `player.html` + `viewer.js`
(the 3D player, no engine needed), `frames.json.gz` (the frames at `--export-fps`,
default 10: never more than the run has, 5 a second at the default tick;
positions and attitude, the attitude to 8 mrad, stored apart as changes from the frame before), `network.json` (as the
engine's `describe_network` gives it over MCP, each drone copy named, with
`copyOf`), `events.jsonl.gz` (the stream slimmed to what a trace event needs: all
non-drone traffic, and one drone in `--export-sample` k, default the viz hint's),
`tally.jsonl.gz` (the engine's tally of the run, `run --tally`, agent-neuron v0.15.0 or later; `--tally-every <ms>`, default 1000), `hint.json` (`vizHint`, title, program, args) and `facts.json` (numbers measured
from the run: drones, duration, ticks a second, formations, closest pass,
reports total and late, world calls, and from the tally the `d` lines' calls a second and their median and max ms, a tick reaching a drone to its answer, kept apart from the world's gathered call; engine version).

The player takes its run from a URL: `player.html?frames=<url>` (JSON or
`.json.gz`; default `./frames.json.gz`), and `view=camera|orbit|audience|side|top`,
`embed=1` (no timeline or buttons; the canvas and picking stay).
While the frames download, a dark pane says "Loading the show… NN%" (bytes read from the response stream
against its `content-length`; the KB received when the length is unknown; a short error if it fails), in
`embed=1` too. Nothing plays until the whole file is in. Inline `player.html`
files of a run work as before. Held in a page (an iframe), it speaks postMessage
(`'*'`, like `neuron-select`):

- host to player `{type: 'clock', t, playing, rate}`: `t` is ms of the run's clock,
  the engine stream's `t` axis (frame k is at `t0 + k * tick`, `t0` in the frames
  file). The player seeks to `t` (between frames it interpolates), sets playing and
  rate, and runs its own clock from there until the next message (send one on every
  play, pause, seek and rate change, and about 4 a second while playing). Past
  the last frame it stays on it.
- player to host `{type: 'clock-seek', t}` when a person scrubs the player's own
  timeline (not with `embed=1`).
- `{type: 'neuron-select', id}` both ways, as before.
- host to player `{type: 'follow', id}`: `id` a drone (`d-N`) picks it and switches to the
  chase camera, flying behind and a little above it along its heading (eased, so it does not
  jitter); `null` ends the chase and returns to the camera in use before. Only from the parent
  window. A pick that is cleared (`neuron-select` with `null`), a drag, the wheel or a pinch, a
  view button or Escape also end it. The player's own controls (not `embed=1`) have a "follow"
  button, shown while a drone is picked, and a label names the drone and its formation.
- player to host `{type: 'ready'}` once it is listening (its frames have loaded), so the host can
  send its clock, pick and follow again: anything sent while the frames loaded was not heard.
- player to host `{type: 'follow', id: null}` when a chase ends in the player itself (a drag,
  Escape, its button), so the host's follow ends too; a chase the host ended is not echoed.

`hint.json` (`vizHint`) also says how a viz should name and follow agents here:
`follow: 'agent', noun: 'drone'`.

`--export-refresh <name>` brings an export up to date without its run (`runs/swarm/` holds only
the last one): `player.html`, `viewer.js` and the hint's viz fields are written again; `sample`,
title, program, args, frames, events, tally and facts stay as they were.

On a phone (a frame at most 560 px wide) the player's controls are one row (play, timeline,
speed, and a "views" button that opens the camera buttons and the size slider over the
canvas), every control at least 40 px high, and the figures line breaks between figures. Touch:
drag to orbit, pinch to zoom, tap to pick (a drone within 28 px of the finger).

### Watching in 3D

With [agent-neuron-viz](https://github.com/overfocus/agent-neuron-viz) checked
out next to this repo:

```sh
cd ../agent-neuron-viz && npm install && npm run dev
# open http://localhost:5180/?attach, then run any demo here
```

The viewer follows `runs/current.json`, which every demo updates. It draws
the network as soon as a run starts, plays the events as they happen, makes
a human neuron breathe while the desk waits on a person, and replays the
whole trace when the run ends.

## How a demo is built

- `demos/<name>/<name>.network.json`: the network: neurons, links, budget,
  costs, effects, thresholds. Checked by `neuron-engine check`.
- `demos/<name>/*.grants.json`: who sits at the desk, their roles, and which
  human neurons each may answer (agent-neuron decision 0010).
- `demos/<name>/neurons/`: the programs, one small file each.
- `demos/<name>/demo.mjs`: the inputs, the run, the narration, the
  `--headless` people, and the report.
- `lib/`: the shared harness: `run.mjs` starts the engine and tails its
  stream, `desk.mjs` is the desk client the headless people use (the same
  `GET /state` and `POST /answer` a person's page makes), `narrate.mjs`.

## What is not built

These are the open items in agent-neuron's
[MULTIPLAYER.md](https://github.com/overfocus/agent-neuron/blob/main/docs/MULTIPLAYER.md):
the desk's state dies with the run (no async table yet); presence is the page
only (no pings); a pool can be lowered only when a trace is injected, not
while it runs; and a run's "settled" moment has no trigger of its own.

## License

MIT.
