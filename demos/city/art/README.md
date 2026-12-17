# The ant city's art

Sprite stacks: each PNG is a strip of horizontal slices, the ground slice on the left, drawn slice by slice in
`../player.js` (`drawStack`), each lifted a little and turned to face its way.

`views.py` draws each object as four orthographic pixel-art views (top, side, front, back), invented here. The strips
were carved from those views by the slicer of [sprite-stacking](https://sprite-stacking.dev/)
(`views_to_slices.py`, MIT, Daniel White), with `--order reading --colours 0 --shade 0.2 --dark-thresh 0`, `--slices`
set to each side view's height, and `--round` for everything but the ant and the queen. To change the art, change
`views.py`, run it, and carve again.

| Strip | Slices | What |
|---|---|---|
| `ant.png` | 6 | a worker's body (its legs are drawn by the player, so they walk) |
| `queen.png` | 8 | a queen, wings folded |
| `mound.png` | 16 | the nest |
| `nursery.png` | 13 | a chamber for brood (room for more ants) |
| `granary.png` | 22 | a chamber for food (a bigger store) |
| `gallery.png` | 32 | a tower of galleries |
| `pile.png` | 8 | food, grey: the player tints it each patch's colour |
