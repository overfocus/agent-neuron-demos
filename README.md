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
`backlog`, `spend`, `refunds`, `invoices`, `aml`, `companies`, `oncall`, `feed`, `brain` or `swarm`. More in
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
| `invoices` | Accounts payable where money moves only when the rules say so. A match agent checks each invoice against its order, its goods receipt and the vendor's bank record. At most 1,000 and clean: paid on its own; to 25,000: the controller decides; over it: the controller and the CFO must both approve (a threshold-2 join: one Deny pays nothing). A price off the order and bank details changed yesterday reach the controller as flags. The CFO answering the controller's item is refused (segregation of duties, from the grants file). Paying is an effect, idempotent by the vendor's invoice number: a resent invoice under a new id is paid once, and a payment that crashes after the money moved is `unknown`, settled by a reconcile run. `--open` serves the live page (`demos/invoices/live/page.html`): the same network file and the same agents (`rules.mjs`) on the engine built as WebAssembly, with you as Ada and Lin. The page host runs no `human` neuron, so there the people are page programs whose answers are yours; each answer replays the run from the start with it known, at the moment you gave it (`live/session.mjs`). `npm run invoices:engine` copies a new build of the engine in. |
| `aml` | Transaction monitoring. Each customer's activity goes to three check agents at once (sanctions, velocity, counterparty); the case waits for all three (`threshold: 3`) and opens on two flags or more. One flag or none is cleared, and the clearing is recorded with what every check said. Newer activity for the same customer replaces the waiting case: the desk withdraws it, the analyst's late answer is refused (`410`), and the new case carries both transactions. Filing the report with the regulator is an effect. |
| `oncall` | A decision that goes stale before it is made: a newer alert for the same service withdraws the waiting ask from the desk, the late answer is refused, and the new ask takes its place. |
| `companies` | Four engines playing two companies: our quay office's run, the pilot office's whole team behind one wrapper (their own engine), the pilot office's dispatch desk (their second engine, where our hire is placed and committed as an effect), and the chart room (their supplier, one node of their graph). The hire crosses two company boundaries and comes back composed with every mark; Kit decides on our desk, which the partners never see. The house rules never name a company - the run's peers file is the whole deployment. On ARR-2 the dispatch desk goes dark mid-hire: an effect that started and does not resolve is unknown, never guessed, never retried; their team answers anyway with their own desk dark, our ledger keeps every arrival, and Kit holds. Take two: no peers file at all - the same house rules rebuild in-house and both vessels clear. |
| `colony` | *n* ants, food and a nest, with no one in charge. The ants are one entry `a` with `count` (agent-neuron v0.14.0 or later) on one http server, the foods beside them, each ant with its own response threshold from its number (eager to reluctant); it forages when the colony is hungry enough for it. The trail is the engine's: the network file's `ground` has the nest lay pheromone per delivery, the engine evaporates it, and every trip is routed by its draw - the strong trail, or the base mass's leak to another food. There are no ant-to-ant links (the engine has none for copies): the nest answers every arrival to every ant (the colony's drumbeat), and an idle ant that hears it rolls its threshold and sets out. The nearest food runs out and a new patch appears on the other side; seeded drop sites surface part-way under `--seed` (default 11: same seed, same take; 0: a fresh map every run). The default is 24 ants and 45 s; `--ants 200 --seconds 75` is the showcase (the stocks scale with the colony). The run has a 3D player of its own (`runs/colony/player.html`) and `--export <name>` writes `runs/colony-export/<name>/` for a host page to show (see "The colony's own view" and "Exporting a colony run"). |
| `feed` | One board, *n* identical agents, and a feed for each. Broadcast against a scored feed on the same posts: in broadcast the board's answer names no `to` and every agent sees every post; in the feed it names the *k* agents with the best record on the post's topic, plus one at random. Every agent is the same program, one long-lived process with its own notebook, and takes a post up more readily the more it has done that topic before. At 24 agents and 240 posts the feed shows each agent 40 posts instead of 240, the same post is taken up twice or more 431 times instead of 2,163, 2% of posts go untaken, and 7 of the 8 topics grow a specialist (1 in broadcast) (agent-neuron decision 0028). At 120 agents broadcast shows 36,000 posts in about 3 seconds, its agents taking up to 16 posts at a time. The figures are from a quiet machine: on a busy one broadcast is slower but the same, and the feed's figures shift a little, since its board picks agents by the notes that have already reached it. In agent-neuron-viz (`?attach`) it is drawn as a swarm: posts as particles in their topic's colour, specialists drifting into clusters. |
| `brain` | A brain made of many owned vaults: each an Obsidian-style folder of markdown notes with `[[wikilinks]]`, owned by one neuron (the copies of one counted entry `v`, one shared serve program, `neurons/vault-serve.mjs`, `effect: true`). A question fans out to every vault (an answer naming no `to`) and the vaults' answers come back to the switchboard as one gathered call (`gather`, agent-neuron v0.13.0 or later) that merges them into one answer, each note cited by vault and note. A write is one signal to the vault it names; that vault applies it, or refuses it (a note another vault owns, a path outside what its `may.write` declares), and the trace records both: no shared writable store, nothing to merge. `--vaults 100` / `1000` scale it; `--peers n` places the vaults by range on `n` loopback peers (decision 0032: peers on one machine, not a network); `--bench` prints the measured numbers at 12, 100 and 1,000 vaults; `--record <dir>` writes real runs for agent-neuron-site's /brain visuals: `brain-12.json.gz` and `brain-100.json.gz` (viewer scenarios with a `swarm` hint, hub `brain`, key `id`) and `brain.json` (`v: 1`: engine, seed, vaults, notes, links, questions, writes, bench). All vaults are invented and written under `runs/`. `--salience` (agent-neuron v0.19.0 or later, decision 0035): three vaults, each its owner's own engine (`peer --network vault.json --journal`) with a journal; each answer deposits on the note its vault ranked first, and the vault's program ranks by what its own journal holds, aged by the wall clock (a half-life of about eight days). The same question twice, a day apart (the journals' instants moved back a day, no waiting): the notes the first run used rank higher the second time. `--record` also writes `brain-100.json` (the 100-vault run's vaults, notes, links and cited answers) and `brain-salience.json`, real runs on simulated days 0 to 30 for the site's fading-memory picture. |
| `mosan` | A memory that picks the next experiment, after MOSAN, the multi-objective state-action network ([Sagnelli et al., 2026](https://iopscience.iop.org/article/10.1088/2632-2153/ae9fb7)): what each action did, one number per objective, weighed by a lens. The experiments are invented, and some crash or hang. A failed call forwards nothing, so the memory is run three ways: `silent` hears successes only, `guess` takes a long silence for a failure, and `told` gathers each try with an `echo` neuron, so an echo that comes back alone is a failed try. No engine feature is needed for any of them. Then the same memory runs on a virtual clock over 500 seeds and eight settings: being told is within 2% of guessing in all of them (agent-neuron decision 0041). It has no language model and is not the paper's system; `demos/mosan/memory.mjs` says what is kept. |
| `story` | A choose-your-own-adventure, built a step at a time (`--step 1` to `8`). Three writers each send a way on, and you pick one on the desk. Each writer is an MCP server behind its own `mcp-neuron` (agent-neuron v0.22.0 or later), so another server with the same one tool, `continue`, takes its place by changing one entry in the network file. The book is a tree in a file: go back to any passage at any time, also while a question is open, and every branch is kept. A writer that hangs costs you one choice, not the story. In step 8 three readers vote. Every step runs the same two programs; only the network file changes. The writers are scripted, except in step 7, where they are Claude models through Claude Code: that one costs money (four pages, 12 calls, were $0.07 on 2026-12-27), and its budget stops at 12 calls until you type a jump. `demos/story/recorded/` is such a run, its book and its events. |
| `kanban` | A kanban board that is a network, with a page to drag cards on. Scripted workers build, check, review and ship the cards; you add, edit, reorder, stop and approve them, as the lead or as a developer who may not. Each card is a key: one new signal about it stops whatever was still being done to the old version, and withdraws the question on somebody's desk. The page says which engine feature just acted on which card. Shipping is an `effect` whose answer is lost once, so the card is `unknown` and a person settles it. A failure tells no other neuron, so an observer reads the live stream and puts a stuck card in Blocked. [Which feature does what](demos/kanban/README.md). |
| `queue` | A large priority queue where priority can be set and grows with age. More work arrives than the workers can do, so thousands of jobs wait, and the same jobs go through three queues: order of arrival, strict priority, and priority + growth × seconds waited. Some waiting jobs are escalated: their priority is set again and they keep their age. The engine queues in order of arrival only, so the queue is a neuron that holds a call open per waiting job and answers in its own order. Every pick is checked against the stream by scoring each waiting job from scratch. A sweep shows what faster growth costs urgent jobs and saves low ones, and `--scale` puts up to 100,000 jobs in the queue at once. [Its limits, and how to address them](#the-queues-limits-and-how-to-address-them). |
| `city` | The ant city: a queen, up to 240 ants and the cities they build, on the engine built as WebAssembly (agent-neuron's page host, decision 0033, not in a release yet), so it runs in a web page. Nobody gives an order. The queen turns food into ants and, when her city is rich, sends a daughter queen to found the next city near good food. Each ant chooses to forage or to build from its own two thresholds and what its nest drums; where it goes, the trail to a patch or the building site, is the engine's draw on the ground (scent for food, cement scent for chambers). `--open` serves the live page (`demos/city/page.html`): tap the ground to drop food, tap an ant to read what its neuron did. Headless, it runs `--seconds` (240) of seed `--seed` (7), and `--feed` drops food by the hungriest city every 20 s. `npm run city:engine` copies a new build of the engine in. |
| `fly` | The drone swarm in a web page: the swarm's world and drones (its own drone program, `demos/swarm/neurons/flight.mjs`) as page programs on the engine built as WebAssembly (agent-neuron's page host, decision 0033, v0.18.1). The visitor picks the formations, or types a word; the world plans each from where the drones are, and the drones fly at twice the recorded swarm's top speeds (`sky({limits})`, `flight.mjs` LIMITS), so every flight takes half as long. Each tick the world gives each drone only its own line and the drones near it, with `itemsTo` (decision 0034), so the engine's work grows with the drones: about a third of a millisecond a drone a second of flight on a laptop, where the whole sky to every drone (`--deliver all`) grows with their square. `--open` serves the live page (`demos/fly/page.html`, written by `npm run fly:page` from the swarm's player page); headless it prints that work at each `--drones` count. `npm run fly:engine` copies a new build of the engine in. |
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
npm run demo colony -- --ants 200 --seconds 75 --export colony-200   # and write runs/colony-export/colony-200/ (a 3D player, the run, the events)
npm run demo colony -- --export-only colony-200      # export the last run (runs/colony/) again, under another name
npm run demo colony -- --export-refresh colony-200   # an export again without its run: only the player and the hint are rewritten
npm run demo feed                     # broadcast, then the feed: 24 agents, 240 posts, the table at the end
npm run demo feed -- --agents 100 --posts 400 --mode feed
npm run demo mosan                    # three memories on the engine, then the 500-seed sweep
npm run demo mosan -- --sweep-only    # the sweep alone: no engine, about a second
npm run demo queue                    # 10,000 jobs through three queues, then how fast priority should grow
npm run demo queue -- --scale 1000,10000,100000   # every job at once: what the queue costs
npm run demo story                    # choose what happens next; type n3 to go back to a passage, `map` for the tree
npm run demo story -- --step 3        # the same game, as far as step 3 builds it
npm run demo kanban -- --open         # the board, in your browser
npm run demo brain                    # 12 vaults: questions with cited answers, a write applied, two refused
npm run demo brain -- --vaults 1000 --peers 4   # 1,000 vaults placed on 4 loopback peers
npm run demo brain -- --salience      # three vaults on journals: the same question twice, a day apart
npm run demo brain -- --bench         # the numbers at 12, 100 and 1,000 vaults
npm run demo brain -- --record runs/brain-record   # real runs as files for the site's /brain visuals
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

### The colony's own view

`runs/colony/player.html` (every run writes it) plays the colony on a tilted 3D ground, plain canvas,
no libraries: the nest mound at the centre, every food a pile that shrinks with its stock (a drop
site appears with a pulse), the trail from the nest to each food glowing with the engine's ground
value at that moment and fading as it evaporates, and the ants as small figures walking out, and
coming home carrying a crumb in the food's colour. The HUD says the time, the deliveries so far,
the food most delivered over the last 10 seconds, and the ants out.

Nothing in it is simulated apart from the run. `colony.json.gz` is derived from the engine's stream:
an ant's trip message to a food is when it set out, the food's answer (the food is an http neuron
that holds its call for the walk out and the walk home) is the delivery reaching the nest, and the
ground events are the trail. The player works out where each ant is at `t` from its trips (nest to
food, food to nest, idle ants milling near the nest). Orbit by drag, pinch or wheel; the buttons
`low` (the default), `side`, `top` and `orbit`; tap or click an ant to pick it, and `follow` chases
it at ground level.

The player takes its run as the swarm's does: `player.html?frames=<url>` (JSON or `.json.gz`;
default `./colony.json.gz`), `view=low|side|top|orbit`, `t=<seconds>`, `size=<n>`, `paused`,
`embed=1` (no timeline or buttons). While the file downloads a dark pane says "Loading the colony... NN%".
Held in a page (an iframe) it speaks postMessage, `'*'`, as the swarm's player does, with ants named `a-N`:

- host to player `{type: 'clock', t, playing, rate}`: `t` is ms of the run's clock, the engine stream's
  `t` axis (`t0` in the file). The player runs its own clock from there until the next message.
- player to host `{type: 'clock-seek', t}` when a person scrubs the player's own timeline (not with `embed=1`).
- `{type: 'neuron-select', id}` both ways, `id` an ant (`a-N`) or `null`.
- host to player `{type: 'follow', id}`: pick that ant and chase it, at ground level behind it, its
  heading eased; `null` ends the chase. Only from the parent window. A pick that is cleared, a drag,
  the wheel or a pinch, a view button or Escape also end it.
- player to host `{type: 'ready'}` once it is listening (its run has loaded), so the host can send its
  clock, pick and follow again.
- player to host `{type: 'follow', id: null}` when a chase ends in the player itself; a chase the host
  ended is not echoed.

On a phone (a frame at most 560 px wide) the controls are one row (play, timeline, speed and a "views"
button that opens the camera buttons and the ant size), every control at least 40 px high; the ants are
drawn larger; tap picks an ant within 28 px of the finger.

### Exporting a colony run

`--export <name>` (after the run) or `--export-only <name>` (the last run in `runs/colony/`) writes
`runs/colony-export/<name>/`: `player.html` + `viewer.js`, `colony.json.gz`, `network.json` (as the engine's
`describe_network` gives it over MCP, each ant copy named, with `copyOf`), `events.jsonl.gz` (the stream
slimmed to what a trace event needs: all non-ant traffic, the ground's writes, and one ant in `--export-sample` k,
default the viz hint's; an ant's answer and its forwarded signal say `food` = the food the trip actually went to, read from the signal whose `cause` is the answer's id, since the engine's draw decides that and the ant only names the food it meant; `meant` keeps the one it named when it differs; an answer the draw sent nowhere stays as the ant said it), `tally.jsonl.gz` (the engine's tally of the run, agent-neuron v0.15.0 or later;
`--tally-every <ms>`, default 1000), `hint.json` (`vizHint`, title, args, ants) and `facts.json` (ants, duration,
deliveries, trips, wasted trips, when berries ran dry, when the honeydew was found, drops found, and from the
tally the ant calls a second and their median and max ms, a tick or a drum reaching an ant to its answer).

`colony.json.gz` (`v: 1`, times in ms of the run's clock): `{ants, tick, t0, end, evaporate, nest: {x, y},
hint, foods: [{id, x, y, stock, appears_ms, distance}], trips: [[ant, food, leave, at, home, delivered]],
ground: [[t, food, v]], stock: [[[t, left]]]}`. A trip is an ant (a number, a-N) and a food (an index into `foods`):
`leave` when its message set out, `home` when the food answered (the delivery at the nest), `at` the middle
(the way out and the way home are the same length), `delivered` 0 when the patch was empty. `ground` is each of the
nest's writes to the engine's ground, the value then (it evaporates `evaporate` a second after), `stock` per food
what its answer said was left at the time an ant took a unit. About 26 KB for 200 ants over 75 s.

`hint.json` (`vizHint`) says how a viz should draw it: hub `nest`, key `food` (and the food keys),
`cluster: true` (ants drift to the food they take most), `follow: 'agent'`, `noun: 'ant'`, and the words for a
caption: `doing: 'carrying'`, `answers: 'trips'`, `lateness: false`, `keyLabel: 'food'`
("a-12 . carrying seeds . 7 trips"). `--export-refresh <name>` rewrites `player.html`, `viewer.js` and the hint's viz
fields without the run; `sample`, title, args, the run, events, tally and facts stay.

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

### The queue's limits, and how to address them

`queue` is built to show the order of a large queue, not to run one for real. Three limits matter if you
copy it. None of the fixes below is built here, and none needs a change to the engine.

| Limit | Why | How to address it |
|---|---|---|
| **No job can wait more than a week.** | A waiting job is a call left open, and the engine ends any call after a week at most (`timeout`, with `silence` on the queue so that a hung queue is still found in 30 seconds). | Accept each job at once: reply quiet and keep the job in the queue's own memory. Hand out the next one as the answer to whatever call comes in when a worker is free: a worker's "done", or a new job. The cost: a job's trace no longer runs from its arrival to its end, so its id has to join the two. |
| **If the queue crashes, the backlog is lost.** | It is held in one process. Each waiting job fails with an error in the trace, and none is tried again. | Do the fix above first, then write each step (job added, priority set, job started, job done) to a file before replying. The engine restarts a crashed `serve` neuron, which reads the file back and carries on. A job that was running at the crash may run twice, so workers must be safe to repeat, for example by checking the job's id. |
| **A worker that fails gets no more jobs.** | A failed call forwards nothing, so the queue never hears that the worker is free. | Give the workers `retry` for failures that pass. For the rest, use `gather` and an echo neuron, as `mosan` does: the queue then hears that a job ended without a result, frees the worker, and can put the job back with its age or set it aside after a few tries. |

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
