// Write demos/fly/page.html: the swarm viewer's page (demos/swarm/demo.mjs `page`), the same markup and styles as a
// recorded run's player, with the viewer and the page's own player after it, and a pane while the engine loads.
// Run it again when the swarm's page changes.
//
//   npm run fly:page
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { page } from '../demos/swarm/demo.mjs';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../demos/fly/page.html');
const scripts = `<div id="loading">Loading the engine\u2026</div>
<style>#loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:16px;background:#05070d;color:#fff;font:600 18px system-ui,sans-serif;z-index:5}#loading[hidden]{display:none}#direct select{width:100%}
/* a narrow frame: the formations as one row that scrolls sideways, above the bar */
@media (max-width:560px),(max-height:480px) and (pointer:coarse){
#direct{top:auto;right:0;left:0;bottom:62px;width:auto;flex-direction:row;overflow-x:auto;padding:0 8px;gap:6px;scrollbar-width:none}
#direct>*{flex:0 0 auto}
#direct select{width:auto}
#direct input{width:150px}
#direct .end{margin-top:0}
#hud{right:10px}
}</style>
<script src="../swarm/viewer.js" data-self></script>
<script type="module" src="player.js"></script>`;
const html = page(scripts, 'The drone swarm, live in your browser').replace('<!DOCTYPE html>', "<!DOCTYPE html>\n<!-- Written by npm run fly:page (bin/fly-page.mjs) from the swarm's player page: change it there. -->\n");
fs.writeFileSync(out, html);
console.log(`demos/fly/page.html (${fs.statSync(out).size} bytes)`);
