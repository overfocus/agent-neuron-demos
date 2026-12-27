# The board

```sh
npm run demo kanban -- --open          # the board in your browser; Ctrl-C closes it
npm run demo kanban -- --board my.json # keep the cards, and carry on with them next time
npm run demo kanban -- --headless      # an invented team works through the week
```

It is free: every worker, check and reviewer is a script, and the bakery is made up. It needs agent-neuron v0.22.0 or later.

## Which feature does what

| On the board | The engine feature |
|---|---|
| "Import from the tracker" | An MCP server with one allowed tool (`mcp-neuron`), and `each`: one list becomes a card each |
| A card waits in Ready, and the most urgent goes first | A `serve` neuron holds each card's call open and answers in its own order; `silence` tells a long wait from a hang |
| Who gets the card | `ground`: a reply that names nobody is drawn by record, which verdicts raise and lower and time fades |
| Three workers, three reviewers | `count` and `group` links |
| Testing, two cards at a time | A network inside the network, with `maxInflight` |
| Every item on a card is checked at once | `each` and `gather`: a check that hangs is noticed, and the others are not lost |
| Two reviewers must agree | `threshold`, with `within` |
| A reviewer that fails is asked again | `retry` |
| A third vote nobody needs, or work on a card you just edited, is stopped | `replaces`, with the card's id as the key |
| Each card has so much effort | `cost`, and a `budget` lowered per card by its size |
| A card cannot go round for ever | `maxHops` |
| Only the lead can ship | `human` neurons, and grants the engine enforces |
| Shipping happens once, and says so when nobody knows | An `http` neuron with `effect`: a lost answer is `unknown` and is not sent again |
| A stuck card reaches Blocked | An observer of the live stream (`session.mjs`), which injects what it saw |

## What the engine does not do

- **It does not order a queue.** It starts waiting calls in the order they came. Priority is `neurons/board.mjs`, and so
  is the limit of three in Doing: with `maxInflight` alone, the oldest card would go first, not the most urgent.
- **It does not tell a neuron that another one failed.** That is why there is an observer.
- **It does not know what a turn is.** When all three reviewers agree, two votes settle it and the third stays held, where
  it can meet a vote from the card's next turn. Every message carries the card's turn, and a mixed pair is no verdict.

## In a web page

`live/session.mjs` runs the same network file and the same board rules on the engine built as WebAssembly
(`engine/`, made by `npm run kanban:engine`). A page has no desk, no programs to start and no network inside a network, so
there the session plays the workers and the people, checks the grants itself, and runs `checks.network.json` on an engine of
its own.

## What is left out

Peers on other machines, confinement (macOS only), shared processes, signed approvals and the journal. A board on one
computer has no use for them.

## Limits

- The page opens on this computer only, and whoever is at it can be Sam or Ada: the engine checks what each may answer, not
  who is sitting there.
- Closing the board while a card is under way puts it back in Backlog. A card that was going live then may be live.
- A lost connection is settled by a person who looks. Here the pretend host knows a card by its id, so shipping it
  twice puts it live once; a real one has to offer that.
