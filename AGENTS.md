# agent-neuron-demos

Demos of agent-neuron's decision surface (Node 22, ESM, no dependencies). Each
demo runs the agent-neuron Rust engine's command line (`neuron-engine run`)
from the sibling checkout; see README.md. The exceptions are `city` and `fly`,
which run in a web page: each uses a committed copy of the engine built as
WebAssembly (`demos/<demo>/engine/`, its commit in `engine/ENGINE`). After the
page host changes in agent-neuron, run `npm run engine:page` there and
`npm run city:engine` or `npm run fly:engine` here. `fly` imports the swarm's
own modules (`../swarm/`): keep `demos/swarm/neurons/flight.mjs`, `plan.mjs`,
`shapes.mjs` and `viewer.js` free of Node imports.

- Run `npm test` before you finish: every demo headless against the real
  engine, with its outcome asserted.
- What a demo needs from the engine goes into agent-neuron (with its tests,
  docs and a decision record), not into a proxy here. The desk, grants,
  choices and the record are the engine's; `lib/desk.mjs` only calls them.
- Check every network file with `neuron-engine check` after changing it.
- Use invented data only: no real names, emails, accounts or paths.
- A demo writes only under `runs/` (git-ignored), never into tracked files.
- Relative imports carry their `.js`/`.mjs` extension.
- A push to `main` publishes the repo: no push without Kevin's go-ahead.
