// The drone swarm, drawn in 3D: a run's frames, played back with an orbit
// camera. No libraries: the drones by WebGL2 (swarmGL: every drone in one
// draw call a kind, so thousands stay smooth), on a 2D canvas when there is
// no WebGL2 or with ?gl=0. The page that holds it (player.html,
// written by demo.mjs) sets `RUN` before this script:
//   RUN = { n, tick, frames: [{ t, formation, settled, minSep, reports, pos, col?, cam? }] }
// A page that flies the swarm itself (demos/fly) gives, with `live`: `feed(add)`, which calls add(frame) for each
// new frame, in place of the demo's /frames stream; `send(what, body)`, which answers a directed pick ({ok, error})
// in place of a POST to the demo; and `keep`, the most frames kept (the oldest go: a page may fly for hours).
// `cam` is the camera drone's report ({eye, look, fov}): the "camera" view
// looks through it, and the other views draw it.
// `pos` is base64 Int16, six a drone: x, y, z in decimetres, then yaw, pitch,
// roll in milliradians. `col` is base64 Uint8, three a drone, on the frames
// where the colours change.
//
// Axes as in shapes.mjs: x right, y away from the audience, z up. A drone is
// drawn as a quadcopter in its own frame (x forward, y left, z up), turned by
// yaw, then pitch (nose up), then roll (right wing down), with its light
// glowing under it. Far away, a drone is its light alone.
/* global RUN */

/**
 * The shared clock: a host page (agent-neuron-viz) sends {type: 'clock', t, playing, rate}, t in
 * ms of the run's clock (the axis of the stream events' t). The clock runs from that anchor, at
 * that rate, until the next message. `now` is any monotonic ms clock (performance.now()).
 */
function swarmClock() {
  let a = { ms: 0, at: 0, playing: false, rate: 1 };
  return {
    /** Follow a message; false (and nothing changed) when its t is not a number. */
    set(m, now) {
      if (!m || typeof m.t !== 'number' || !Number.isFinite(m.t)) return false;
      a = { ms: m.t, at: now, playing: m.playing === true, rate: typeof m.rate === 'number' && m.rate > 0 && Number.isFinite(m.rate) ? m.rate : a.rate };
      return true;
    },
    at: (now) => a.ms + (a.playing ? (now - a.at) * a.rate : 0),
    playing: () => a.playing,
    rate: () => a.rate,
  };
}

/** What the loading pane says: a percent when the total is known, else the KB received. */
function swarmProgress(received, total) {
  if (total > 0) return `Loading the show\u2026 ${Math.min(100, Math.floor((received / total) * 100))}%`;
  return `Loading the show\u2026 ${Math.round(received / 1024)} KB`;
}

/** A run from a URL: JSON, or gzipped JSON whether or not the server already decoded it (gzip's first two bytes tell). `onProgress(received, total)` runs as bytes arrive; total is 0 when the length is unknown. */
async function swarmLoad(url, onProgress) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const total = Number(r.headers.get('content-length')) || 0; // shortcut: a server that decodes gzip itself sends the encoded length, so the percent may pass 100 (capped); upgrade if one does
  const chunks = [];
  let got = 0;
  if (r.body && onProgress) {
    const rd = r.body.getReader();
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress(got, total);
    }
  } else chunks.push(new Uint8Array(await r.arrayBuffer()));
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.length; }
  return swarmParse(bytes);
}
async function swarmParse(bytes) {
  const gz = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const raw = gz ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))) : new Response(bytes);
  const run = JSON.parse(await raw.text());
  if (!(run.n > 0) || !(run.tick > 0) || !Array.isArray(run.frames)) throw new Error('not a swarm run: needs n, tick and frames');
  return run;
}

/**
 * A frame of an exported run (RUN.delta): `pos` is x, y, z a drone and `att` yaw, pitch, roll in
 * units of RUN.q milliradians, each as the change from the frame before (`prev`, what this
 * returned for it: {p, a}; Int16 wraps as it was taken). Returns {p, a} and `six`: the
 * x, y, z, yaw, pitch, roll in the units the player draws from.
 */
function swarmUnpack(f, prev, q, dec) {
  const p = dec(f.pos);
  const a = dec(f.att);
  if (prev)
    for (let i = 0; i < p.length; i++) {
      p[i] += prev.p[i];
      a[i] += prev.a[i];
    }
  const six = new Int16Array(2 * p.length);
  for (let i = 0; i < p.length / 3; i++)
    for (let j = 0; j < 3; j++) {
      six[6 * i + j] = p[3 * i + j];
      six[6 * i + 3 + j] = a[3 * i + j] * q;
    }
  return { p, a, six };
}

/**
 * The chase camera behind a drone (x, y, z in m, `yaw` the heading, radians) as the eye and the
 * point it looks at: `back` m behind it along the heading, `up` above it, looking `back` m ahead of it.
 * The caller passes a smoothed yaw (swarmEase); `scale` is the drone's drawn size, so a bigger
 * drone is followed from further off.
 */
function swarmChase([x, y, z], yaw, scale = 1) {
  const back = 4 + 3 * scale;
  const up = 1.5 + scale;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { eye: [x - c * back, y - s * back, z + up], look: [x + c * back, y + s * back, z], fov: 65 };
}

/** An angle eased toward `to` by the short way round: the share `dt * rate` of the gap (at most all of it). */
function swarmEase(cur, to, dt, rate = 4) {
  return cur + Math.atan2(Math.sin(to - cur), Math.cos(to - cur)) * Math.min(1, dt * rate);
}

/**
 * The drones drawn by the graphics card (WebGL2): the sky, the ground's grid, every light's glow, every airframe's
 * rotor discs, arms and nose, each kind in one draw call for all the drones (instanced), so the cost hardly grows
 * with them. The shaders do what the 2D drawing does a drone at a time (turn, project; the 2D canvas draws the
 * same when there is no WebGL2, or with ?gl=0). The 2D canvas above it draws the rest (the picked drone's ring, the
 * camera drone). Returns null when the browser has no WebGL2.
 *   render({W, H, eye, r, u, fw, focal, scale, n, inst, ground})  inst: Float32Array, 9 a drone (x, y, z, yaw,
 *   pitch, roll, r, g, b; colours 0 to 1), ground: Float32Array, 3 a point, two a line
 */
function swarmGL(cv, shape) {
  const gl = cv.getContext('webgl2', { alpha: false, antialias: true, premultipliedAlpha: false });
  if (!gl) return null;
  // The world to the clip space: the 2D project()'s camera (eye, right, up, forward, focal in canvas pixels), with
  // a near plane at 1 m as there (a point nearer is not drawn).
  const CAMERA = `
uniform vec3 uEye, uR, uU, uF;
uniform float uFocal, uScale;
uniform vec2 uView;
vec4 clipOf(vec3 w) {
  vec3 d = w - uEye;
  float z = dot(d, uF);
  const float N = 1.0, FAR = 100000.0;
  return vec4(dot(d, uR) * uFocal / (0.5 * uView.x), dot(d, uU) * uFocal / (0.5 * uView.y), z * (FAR + N) / (FAR - N) - 2.0 * FAR * N / (FAR - N), z);
}
// A body point to the world: yaw, then pitch (nose up), then roll (right wing down), as turn() in the 2D drawing.
vec3 turn(vec3 b, vec3 a) {
  float c = cos(a.z), s = sin(a.z);
  b = vec3(b.x, b.y * c - b.z * s, b.y * s + b.z * c);
  c = cos(-a.y); s = sin(-a.y);
  b = vec3(b.x * c + b.z * s, b.y, -b.x * s + b.z * c);
  c = cos(a.x); s = sin(a.x);
  return vec3(b.x * c - b.y * s, b.x * s + b.y * c, b.z);
}
const vec4 AWAY = vec4(2.0, 2.0, 2.0, 1.0); // outside the view: a vertex not drawn
`;
  const ARM = shape.ARM;
  function program(vs, fs) {
    const p = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, `#version 300 es\nprecision highp float;\n${src}`);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (let k = 0; k < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); k++) {
      const name = gl.getActiveUniform(p, k).name;
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u, a: (name) => gl.getAttribLocation(p, name) };
  }
  // The sky: a triangle over the whole view, darker at the top.
  const sky = program(
    `out float vY; void main() { vec2 c = vec2(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0); vY = c.y; gl_Position = vec4(c, 0.0, 1.0); }`,
    `in float vY; out vec4 o; void main() { o = vec4(mix(vec3(16, 23, 38), vec3(5, 7, 13), (vY + 1.0) * 0.5) / 255.0, 1.0); }`,
  );
  const ground = program(`${CAMERA} in vec3 aP; void main() { gl_Position = clipOf(aP); }`, `out vec4 o; void main() { o = vec4(120.0, 150.0, 200.0, 0.13 * 255.0) / 255.0; }`);
  // A light: a square about the drone, as wide as the 2D glow (at least 2.5 pixels), shaded as its gradient.
  const glow = program(
    `${CAMERA}
in vec2 aCorner; in vec3 aPos; in vec3 aCol; out vec2 vC; out vec3 vCol;
void main() {
  vec4 c = clipOf(aPos);
  vC = aCorner; vCol = aCol;
  if (c.w < 1.0 || aCol.r + aCol.g + aCol.b == 0.0) { gl_Position = AWAY; return; }
  float r = max(2.5, uFocal / c.w * uScale * 1.1);
  gl_Position = c + vec4(aCorner * r / (0.5 * uView) * c.w, 0.0, 0.0);
}`,
    `in vec2 vC; in vec3 vCol; out vec4 o;
void main() {
  float t = length(vC);
  float a = t < 0.35 ? mix(0.95, 0.35, t / 0.35) : mix(0.35, 0.0, min(1.0, (t - 0.35) / 0.65));
  o = vec4(vCol, a);
}`,
  );
  // Near enough to see (the 2D drawing's rule: an arm at least 3 pixels long): the airframe.
  const NEAR = `bool small(vec4 c) { return c.w < 1.0 || uFocal / c.w * uScale * ${ARM.toFixed(3)} < 3.0; }`;
  // The rotor discs: triangles about each arm's tip, filled faintly.
  const fill = program(
    `${CAMERA} ${NEAR}
in vec3 aB; in vec3 aPos; in vec3 aAng;
void main() {
  if (small(clipOf(aPos))) { gl_Position = AWAY; return; }
  gl_Position = clipOf(aPos + turn(aB * uScale, aAng));
}`,
    `out vec4 o; void main() { o = vec4(150.0 / 255.0, 170.0 / 255.0, 200.0 / 255.0, 0.18); }`,
  );
  // The strokes (arms, the discs' rims, the nose): each a segment from aA to aB in the body, widened on the screen
  // (lines in WebGL are a pixel wide): a quad of 6 vertices, aEnd which end, aSide which side. aKind 0: an arm,
  // 1: the nose (the light's colour, wider), 2: a rim's edge (lengthened half its width at both ends, so the
  // edges meet as the 2D path's joins).
  const stroke = program(
    `${CAMERA} ${NEAR}
in vec3 aA, aB; in float aEnd, aSide, aKind; in vec3 aPos, aAng, aCol; out vec4 vCol;
void main() {
  vec4 c = clipOf(aPos);
  if (small(c)) { gl_Position = AWAY; return; }
  vec4 ca = clipOf(aPos + turn(aA * uScale, aAng));
  vec4 cb = clipOf(aPos + turn(aB * uScale, aAng));
  if (ca.w < 1.0 || cb.w < 1.0) { gl_Position = AWAY; return; }
  vec2 hv = 0.5 * uView;
  vec2 sa = ca.xy / ca.w * hv, sb = cb.xy / cb.w * hv;
  vec2 d = sb - sa;
  float l = length(d);
  vec2 dir = l > 0.0 ? d / l : vec2(1.0, 0.0);
  float px = uFocal / c.w * uScale;
  float w = aKind == 1.0 ? max(1.5, px * 0.1) : max(1.0, px * 0.06);
  vec4 e = aEnd < 0.5 ? ca : cb;
  vec2 s = (aEnd < 0.5 ? sa : sb) + vec2(-dir.y, dir.x) * aSide * w * 0.5;
  if (aKind == 2.0) s += dir * (aEnd < 0.5 ? -0.5 : 0.5) * w;
  gl_Position = vec4(s / hv * e.w, e.z, e.w);
  bool dark = aCol.r + aCol.g + aCol.b == 0.0;
  vCol = aKind == 1.0 ? (dark ? vec4(220.0 / 255.0, 220.0 / 255.0, 220.0 / 255.0, 0.8) : vec4(aCol, 1.0)) : vec4(205.0 / 255.0, 215.0 / 255.0, 235.0 / 255.0, 0.9);
}`,
    `in vec4 vCol; out vec4 o; void main() { o = vCol; }`,
  );

  // The airframe's geometry, in the body (metres, before the size slider): as the 2D drawing's.
  const fills = [];
  const segs = [];
  for (const [ax, ay] of shape.ARMS) {
    segs.push([0, 0, 0.05, ax, ay, 0.05, 0]);
    const rim = shape.ROTOR_PTS.map(([rx, ry]) => [ax + rx, ay + ry, 0.08]);
    rim.forEach((p, k) => {
      const q = rim[(k + 1) % rim.length];
      fills.push(ax, ay, 0.08, ...p, ...q);
      segs.push([...p, ...q, 2]);
    });
  }
  segs.push([0, 0, 0.05, ARM * 1.3, 0, 0.05, 1]);
  const strokeVerts = [];
  for (const [x0, y0, z0, x1, y1, z1, kind] of segs)
    for (const [end, side] of [
      [0, -1],
      [0, 1],
      [1, -1],
      [1, -1],
      [0, 1],
      [1, 1],
    ])
      strokeVerts.push(x0, y0, z0, x1, y1, z1, end, side, kind);

  const buffer = (data, usage = gl.STATIC_DRAW) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    return b;
  };
  const instBuf = gl.createBuffer();
  const groundBuf = gl.createBuffer();
  const cornerBuf = buffer(new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]));
  const fillBuf = buffer(new Float32Array(fills));
  const strokeBuf = buffer(new Float32Array(strokeVerts));
  /** Point attribute `name` of `prog` at `buf`: `size` floats from `offset` in a vertex of `stride` floats; per drone if `inst`. */
  function attr(prog, name, buf, size, stride, offset, inst = false) {
    const at = prog.a(name);
    if (at < 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride * 4, offset * 4);
    gl.vertexAttribDivisor(at, inst ? 1 : 0);
  }
  const vao = (prog, setup) => {
    const v = gl.createVertexArray();
    gl.bindVertexArray(v);
    setup(prog);
    gl.bindVertexArray(null);
    return v;
  };
  const drone = (p) => {
    attr(p, 'aPos', instBuf, 3, 9, 0, true);
    attr(p, 'aAng', instBuf, 3, 9, 3, true);
    attr(p, 'aCol', instBuf, 3, 9, 6, true);
  };
  const vaos = {
    sky: vao(sky, () => {}),
    ground: vao(ground, (p) => attr(p, 'aP', groundBuf, 3, 3, 0)),
    glow: vao(glow, (p) => {
      attr(p, 'aCorner', cornerBuf, 2, 2, 0);
      drone(p);
    }),
    fill: vao(fill, (p) => {
      attr(p, 'aB', fillBuf, 3, 3, 0);
      drone(p);
    }),
    stroke: vao(stroke, (p) => {
      attr(p, 'aA', strokeBuf, 3, 9, 0);
      attr(p, 'aB', strokeBuf, 3, 9, 3);
      attr(p, 'aEnd', strokeBuf, 1, 9, 6);
      attr(p, 'aSide', strokeBuf, 1, 9, 7);
      attr(p, 'aKind', strokeBuf, 1, 9, 8);
      drone(p);
    }),
  };
  let instCap = 0;
  function use(prog, s) {
    gl.useProgram(prog.p);
    const u = prog.u;
    if (u.uEye) {
      gl.uniform3fv(u.uEye, s.eye);
      gl.uniform3fv(u.uR, s.r);
      gl.uniform3fv(u.uU, s.u);
      gl.uniform3fv(u.uF, s.fw);
      gl.uniform1f(u.uFocal, s.focal);
      gl.uniform2f(u.uView, s.W, s.H);
    }
    if (u.uScale) gl.uniform1f(u.uScale, s.scale);
  }
  let lost = false;
  cv.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    lost = true;
  });
  return {
    get lost() {
      return lost || gl.isContextLost();
    },
    render(s) {
      gl.viewport(0, 0, s.W, s.H);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      use(sky, s);
      gl.bindVertexArray(vaos.sky);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindBuffer(gl.ARRAY_BUFFER, groundBuf);
      gl.bufferData(gl.ARRAY_BUFFER, s.ground, gl.DYNAMIC_DRAW);
      use(ground, s);
      gl.bindVertexArray(vaos.ground);
      gl.drawArrays(gl.LINES, 0, s.ground.length / 3);

      gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
      if (s.inst.length > instCap) {
        instCap = s.inst.length;
        gl.bufferData(gl.ARRAY_BUFFER, instCap * 4, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, s.inst);
      // The lights, added (as the 2D drawing's 'lighter'), then the airframes over them.
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      use(glow, s);
      gl.bindVertexArray(vaos.glow);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, s.n);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      use(fill, s);
      gl.bindVertexArray(vaos.fill);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, fills.length / 3, s.n);
      use(stroke, s);
      gl.bindVertexArray(vaos.stroke);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, strokeVerts.length / 9, s.n);
      gl.bindVertexArray(null);
    },
  };
}

function swarmPlayer(RUN) {
  const canvas = document.getElementById('c');
  const g = canvas.getContext('2d');
  const $ = (id) => document.getElementById(id);
  const n = RUN.n;

  // Frames: positions and attitudes decoded once; colours carried forward.
  const dec16 = (s) => {
    const b = atob(s);
    const u = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return new Int16Array(u.buffer);
  };
  const dec8 = (s) => {
    const b = atob(s);
    const u = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u;
  };
  // Frames arrive all at once (a finished run) or one a tick (RUN.live: from
  // the demo's live page, over /frames). Each is decoded as it comes: its
  // positions, its colours (carried forward), where they last changed, and
  // the formation in the air it should frame.
  const F = [];
  const P = [];
  const C = [];
  const changedAt = [];
  const fit = [];
  // Where the colours last changed, to blend from the colours before over FADE frames.
  const FADE = Math.max(1, Math.round(800 / RUN.tick));
  let colNow = new Uint8Array(3 * n).fill(255);
  let lastChange = 0;
  function framing(p) {
    const l = [Infinity, Infinity, Infinity];
    const h = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) {
      if (p[6 * i + 2] < 50) continue; // under 5 m: the pad is not what to frame
      for (let a = 0; a < 3; a++) {
        l[a] = Math.min(l[a], p[6 * i + a] / 10);
        h[a] = Math.max(h[a], p[6 * i + a] / 10);
      }
    }
    if (!Number.isFinite(l[0])) return null;
    return { mid: [(l[0] + h[0]) / 2, (l[1] + h[1]) / 2, (l[2] + h[2]) / 2], size: Math.max(30, h[0] - l[0], h[1] - l[1], h[2] - l[2]) };
  }
  let packed = null; // the last exported frame, unpacked
  function addFrame(f) {
    const k = F.length;
    F.push(f);
    if (RUN.delta) {
      packed = swarmUnpack(f, packed, RUN.q, dec16);
      P.push(packed.six);
    } else P.push(typeof f.pos === 'string' ? dec16(f.pos) : f.pos); // a page's own frames come as typed arrays
    if (f.col) colNow = typeof f.col === 'string' ? dec8(f.col) : f.col;
    C.push(colNow);
    if (f.col && k > 0) lastChange = k;
    changedAt.push(lastChange);
    fit.push(framing(P[k]));
  }
  for (const f of RUN.frames) addFrame(f);
  /** Over RUN.keep frames, the oldest go (a quarter of them at once), and every index into them moves down. */
  function trim() {
    if (!RUN.keep || F.length <= RUN.keep) return;
    const d = Math.ceil(RUN.keep / 4);
    for (const a of [F, P, C, fit]) a.splice(0, d);
    changedAt.splice(0, d);
    for (let k = 0; k < changedAt.length; k++) changedAt[k] = Math.max(0, changedAt[k] - d);
    lastChange = Math.max(0, lastChange - d);
    tau = Math.max(0, tau - d);
  }

  const first = fit.find(Boolean);
  let mid = first ? first.mid.slice() : [0, 0, 20];
  let size = first ? first.size : 60;

  // The camera: an orbit about `mid`.
  // `auto`: the distance follows the formation's size (DIST times it) until you zoom.
  const DIST = 1.45; // fits a 50 degree view, with a margin
  // `chase`: behind the picked drone (chaseYaw is its heading, eased); `before` is the camera it left.
  const cam = { yaw: -Math.PI / 2, pitch: 0.12, dist: size * DIST, spin: false, auto: true, chase: false, chaseYaw: 0 };
  let before = null;
  const views = {
    audience: () => Object.assign(cam, { drone: false, yaw: -Math.PI / 2, pitch: 0.12, spin: false, auto: true }),
    side: () => Object.assign(cam, { drone: false, yaw: 0, pitch: 0.12, spin: false, auto: true }),
    top: () => Object.assign(cam, { drone: false, yaw: -Math.PI / 2, pitch: 1.45, spin: false, auto: true }),
    orbit: () => Object.assign(cam, { drone: false, pitch: 0.3, spin: true, auto: true }),
    camera: () => Object.assign(cam, { drone: true, spin: false }),
    fit: () => Object.assign(cam, { drone: false, auto: true }),
  };

  let W = 0;
  let H = 0;
  let focal = 1;
  let eye = [0, 0, 0];
  let basis = null;
  let hasDrone = F.some((f) => f.cam);
  /** The camera drone's pose at playback position k + a, or null. */
  function droneCam(k, a) {
    const c0 = F[k].cam;
    const c1 = F[Math.min(F.length - 1, k + 1)].cam ?? c0;
    if (!c0) return null;
    const l = (u, v) => u.map((c, j) => c + (v[j] - c) * a);
    return { eye: l(c0.eye, c1.eye), look: l(c0.look, c1.look), fov: c0.fov + (c1.fov - c0.fov) * a };
  }
  function setCamera(k, a) {
    const dc = cam.chase && picked >= 0 ? swarmChase(sample(k, a, picked), cam.chaseYaw, scale) : cam.drone ? droneCam(k, a) : null;
    let look = mid;
    let fov = 50;
    if (dc) {
      eye = dc.eye;
      look = dc.look;
      fov = dc.fov;
    } else {
      const cp = Math.cos(cam.pitch);
      eye = [mid[0] + cam.dist * cp * Math.cos(cam.yaw), mid[1] + cam.dist * cp * Math.sin(cam.yaw), mid[2] + cam.dist * Math.sin(cam.pitch)];
    }
    const f = [look[0] - eye[0], look[1] - eye[1], look[2] - eye[2]];
    const fl = Math.hypot(...f);
    const fw = f.map((c) => c / fl);
    let r = [fw[1], -fw[0], 0];
    const rl = Math.hypot(...r) || 1;
    r = r.map((c) => c / rl);
    const u = [r[1] * fw[2] - r[2] * fw[1], r[2] * fw[0] - r[0] * fw[2], r[0] * fw[1] - r[1] * fw[0]];
    basis = { fw, r, u };
    focal = H / (2 * Math.tan((fov * Math.PI) / 360));
  }
  /** World point to [sx, sy, depth], or null behind the camera. */
  function project(x, y, z) {
    const d = [x - eye[0], y - eye[1], z - eye[2]];
    const depth = d[0] * basis.fw[0] + d[1] * basis.fw[1] + d[2] * basis.fw[2];
    if (depth < 1) return null;
    const sx = d[0] * basis.r[0] + d[1] * basis.r[1] + d[2] * basis.r[2];
    const sy = d[0] * basis.u[0] + d[1] * basis.u[1] + d[2] * basis.u[2];
    return [W / 2 + (sx / depth) * focal, H / 2 - (sy / depth) * focal, depth];
  }

  // A quadcopter in its own frame (metres, before the size slider).
  const ARM = 0.35;
  const ROTOR = 0.2;
  const ROTOR_PTS = Array.from({ length: 8 }, (_, k) => [Math.cos((k / 8) * 2 * Math.PI) * ROTOR, Math.sin((k / 8) * 2 * Math.PI) * ROTOR]);
  const ARMS = [
    [ARM, ARM],
    [ARM, -ARM],
    [-ARM, -ARM],
    [-ARM, ARM],
  ];
  /** Body point to world, turned by yaw, pitch (nose up), roll (right wing down). */
  function turn(b, yaw, pitch, roll) {
    let [x, y, z] = b;
    // roll about x
    let c = Math.cos(roll);
    let s = Math.sin(roll);
    [y, z] = [y * c - z * s, y * s + z * c];
    // pitch about y, nose up for a positive pitch
    c = Math.cos(-pitch);
    s = Math.sin(-pitch);
    [x, z] = [x * c + z * s, -x * s + z * c];
    // yaw about z
    c = Math.cos(yaw);
    s = Math.sin(yaw);
    return [x * c - y * s, x * s + y * c, z];
  }

  let tau = 0; // playback position, in frames
  // The run's clock (ms, the stream events' axis) at frame k: frame 0 at RUN.t0 (the file's, else its tick number times the tick).
  const q = new URLSearchParams(location.search);
  const embed = q.get('embed') === '1';
  // The page that holds this one: messages are taken from it and sent to it only at this origin, its own by default
  // (?host=<origin> when the embedder is another site). shortcut: an opaque origin (a file) is sent to '*', its messages still checked.
  let hostOrigin = location.origin;
  try {
    if (q.has('host')) hostOrigin = new URL(q.get('host')).origin;
  } catch {
    console.warn('?host is not an origin: the player\'s own is used');
  }
  const tellHost = (m) => window.parent.postMessage(m, hostOrigin === 'null' ? '*' : hostOrigin);
  // The drones drawn by the graphics card (swarmGL), on a canvas under this one, which draws only what is over them
  // (the picked drone's ring, the camera drone). ?gl=0, or no WebGL2: all of it on this one, in 2D.
  let glr = null;
  let glc = null;
  if (q.get('gl') !== '0') {
    try {
      glc = document.createElement('canvas');
      glc.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
      glr = swarmGL(glc, { ARM, ARMS, ROTOR_PTS });
      if (glr) canvas.before(glc);
    } catch (e) {
      console.warn('the drones are drawn in 2D: WebGL did not start', e);
      glr = null;
    }
    if (!glr) glc = null;
  }
  const inst = new Float32Array(9 * n);
  const msOf = (k) => (RUN.t0 ?? (F[0]?.t ?? 1) * RUN.tick) + k * RUN.tick;
  const clock = swarmClock();
  let synced = false; // a host's clock message has come: it sets the time from now on
  const reanchor = () => clock.set({ t: msOf(tau), playing, rate: speed }, performance.now());
  // A person moved the time: follow it here, and tell the host (not when embedded: its timeline is the host's).
  function jump(k) {
    tau = k;
    following = false;
    if (synced) reanchor();
    if (held && !embed) tellHost({ type: 'clock-seek', t: msOf(k) });
  }
  let playing = true;
  let speed = 1;
  // Drone size: drawn larger than life so a big show's airframes are seen;
  // a small formation needs less. The slider, or #size=, sets it by hand.
  const autoScale = () => Math.max(1, Math.min(6, Math.round((size / 40) * 2) / 2));
  let scale = autoScale();
  let scaleByHand = false;
  $('size').value = String(scale);

  function sample(k0, a, i) {
    const p0 = P[k0];
    const p1 = P[Math.min(P.length - 1, k0 + 1)];
    // The frames either side, for a curve through the four (Catmull-Rom): a drone's speed changes smoothly from one
    // frame to the next, where a straight line between each two turned it at every frame, a jolt a tick.
    const pm = P[Math.max(0, k0 - 1)];
    const p2 = P[Math.min(P.length - 1, k0 + 2)];
    const at = (p, j) => p[6 * i + j];
    const a2 = a * a;
    const a3 = a2 * a;
    const curve = (j) => {
      const [u0, u1, u2, u3] = [at(pm, j), at(p0, j), at(p1, j), at(p2, j)];
      return 0.5 * (2 * u1 + (u2 - u0) * a + (2 * u0 - 5 * u1 + 4 * u2 - u3) * a2 + (3 * u1 - u0 - 3 * u2 + u3) * a3) / 10;
    };
    const ang = (j) => {
      const u = at(p0, j) / 1000;
      const v = at(p1, j) / 1000;
      return u + Math.atan2(Math.sin(v - u), Math.cos(v - u)) * a;
    };
    return [curve(0), curve(1), Math.max(0, curve(2)), ang(3), ang(4), ang(5)]; // not under the ground on landing
  }
  function colourOf(k, i) {
    const c = C[k];
    const since = k - changedAt[k];
    if (changedAt[k] === 0 || since >= FADE) return [c[3 * i], c[3 * i + 1], c[3 * i + 2]];
    const b = C[Math.max(0, changedAt[k] - 1)];
    const w = since / FADE;
    return [0, 1, 2].map((j) => Math.round(b[3 * i + j] + (c[3 * i + j] - b[3 * i + j]) * w));
  }

  /** The ground's grid about the formation: its lines, each [from, to]. */
  function groundLines() {
    const step = size > 300 ? 20 : 10;
    const ext = Math.ceil((size * 0.9) / step) * step;
    const out = [];
    for (let v = -ext; v <= ext; v += step) {
      out.push([
        [mid[0] + v, mid[1] - ext, 0],
        [mid[0] + v, mid[1] + ext, 0],
      ]);
      out.push([
        [mid[0] - ext, mid[1] + v, 0],
        [mid[0] + ext, mid[1] + v, 0],
      ]);
    }
    return out;
  }
  function drawGround() {
    g.strokeStyle = 'rgba(120,150,200,0.13)';
    g.lineWidth = 1;
    {
      for (const [a, b] of groundLines()) {
        const p = project(...a);
        const q = project(...b);
        if (!p || !q) continue;
        g.beginPath();
        g.moveTo(p[0], p[1]);
        g.lineTo(q[0], q[1]);
        g.stroke();
      }
    }
  }

  const infoEls = Array.from({ length: 5 }, () => document.createElement('span'));
  $('info').replaceChildren(...infoEls);
  // A light's glow, drawn once a colour into a small canvas and stamped after: a gradient made new for every drone
  // every frame was most of a frame's cost. Colours are rounded to 16 levels a channel for the cache.
  const glows = new Map();
  const GLOW = 64;
  function glowOf(col) {
    const key = ((col[0] >> 4) << 8) | ((col[1] >> 4) << 4) | (col[2] >> 4);
    let c = glows.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = GLOW;
    const x = c.getContext('2d');
    const rgb = `${col[0]},${col[1]},${col[2]}`;
    const gr = x.createRadialGradient(GLOW / 2, GLOW / 2, 0, GLOW / 2, GLOW / 2, GLOW / 2);
    gr.addColorStop(0, `rgba(${rgb},0.95)`);
    gr.addColorStop(0.35, `rgba(${rgb},0.35)`);
    gr.addColorStop(1, `rgba(${rgb},0)`);
    x.fillStyle = gr;
    x.fillRect(0, 0, GLOW, GLOW);
    if (glows.size > 512) glows.clear();
    glows.set(key, c);
    return c;
  }

  function draw() {
    if (!F.length) return;
    const k = Math.max(0, Math.min(P.length - 1, Math.floor(tau)));
    const a = Math.min(1, tau - k);
    if (glr?.lost) {
      // The graphics card's context is gone (the browser took it back): 2D from now on.
      glc.remove();
      glr = glc = null;
    }
    setCamera(k, a);
    if (glr) g.clearRect(0, 0, W, H);
    else {
      const sky = g.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, '#05070d');
      sky.addColorStop(1, '#101726');
      g.fillStyle = sky;
      g.fillRect(0, 0, W, H);
      drawGround();
    }

    const list = [];
    for (let i = 0; i < n; i++) {
      const s = sample(k, a, i);
      const p = project(s[0], s[1], s[2]);
      if (p) list.push({ i, s, p });
      if (glr) {
        const col = colourOf(k, i);
        inst.set(s, 9 * i);
        inst[9 * i + 6] = col[0] / 255;
        inst[9 * i + 7] = col[1] / 255;
        inst[9 * i + 8] = col[2] / 255;
      }
    }
    shown = list;
    if (glr) {
      const ground = new Float32Array(groundLines().flat(2));
      glr.render({ W, H, eye, r: basis.r, u: basis.u, fw: basis.fw, focal, scale, n, inst, ground });
    } else drawDrones2D(k, list);
    drawOver(k, a, list);
  }
  /** The lights and airframes in 2D (no WebGL2, or ?gl=0): far to near. */
  function drawDrones2D(k, list) {
    list.sort((u, v) => v.p[2] - u.p[2]);
    // The lights first, all in one pass of added light (a glow adds the same whatever is drawn before it), then the
    // airframes, far to near.
    g.globalCompositeOperation = 'lighter';
    for (const { i, s, p } of list) {
      const col = colourOf(k, i);
      if (col[0] + col[1] + col[2] === 0) continue;
      const r = Math.max(2.5, (focal / p[2]) * scale * 1.1);
      g.drawImage(glowOf(col), p[0] - r, p[1] - r, 2 * r, 2 * r);
    }
    g.globalCompositeOperation = 'source-over';
    for (const { i, s, p } of list) {
      const [x, y, z, yaw, pitch, roll] = s;
      const px = focal / p[2]; // pixels per metre here
      const col = colourOf(k, i);
      const rgb = `${col[0]},${col[1]},${col[2]}`;
      const dark = col[0] + col[1] + col[2] === 0;
      // Near enough: the airframe, turned.
      if (px * scale * ARM < 3) continue;
      const w = (b) => {
        const t = turn(
          b.map((c) => c * scale),
          yaw,
          pitch,
          roll,
        );
        return project(x + t[0], y + t[1], z + t[2]);
      };
      const hub = w([0, 0, 0.05]);
      g.lineWidth = Math.max(1, px * scale * 0.06);
      g.strokeStyle = 'rgba(205,215,235,0.9)';
      g.fillStyle = 'rgba(150,170,200,0.18)';
      // The four arms and their rotor discs as one path: one fill and one stroke a drone, not eight.
      g.beginPath();
      for (const [ax, ay] of ARMS) {
        const tip = w([ax, ay, 0.05]);
        if (!hub || !tip) continue;
        g.moveTo(hub[0], hub[1]);
        g.lineTo(tip[0], tip[1]);
        // The rotor disc about the arm's tip.
        let open = false;
        for (const [rx, ry] of ROTOR_PTS) {
          const q = w([ax + rx, ay + ry, 0.08]);
          if (!q) continue;
          if (!open) g.moveTo(q[0], q[1]);
          else g.lineTo(q[0], q[1]);
          open = true;
        }
        if (open) g.closePath();
      }
      g.fill();
      g.stroke();
      // The nose: a mark from the hub forward, in the light's colour.
      const nose = w([ARM * 1.3, 0, 0.05]);
      if (hub && nose) {
        g.strokeStyle = dark ? 'rgba(220,220,220,0.8)' : `rgb(${rgb})`;
        g.lineWidth = Math.max(1.5, px * scale * 0.1);
        g.beginPath();
        g.moveTo(hub[0], hub[1]);
        g.lineTo(nose[0], nose[1]);
        g.stroke();
      }
    }

  }
  /** What is drawn over the drones, on the 2D canvas: the picked drone's ring, the camera drone, the figures. */
  function drawOver(k, a, list) {
    // The picked drone: a ring and its neuron's id.
    const hit = picked >= 0 && list.find((d) => d.i === picked);
    if (hit) {
      const r = Math.max(9, (focal / hit.p[2]) * scale * 1.4);
      g.strokeStyle = 'rgba(255,255,255,0.9)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(hit.p[0], hit.p[1], r, 0, 2 * Math.PI);
      g.stroke();
      g.fillStyle = '#fff';
      g.font = '12px system-ui, sans-serif';
      g.fillText(idOf(picked), hit.p[0] + r + 4, hit.p[1] + 4);
    }

    // The camera drone, when it is not the one looking: a red body and its line of sight.
    const dc = !cam.drone && droneCam(k, a);
    if (dc) {
      const p = project(...dc.eye);
      const q = project(...dc.eye.map((c, j) => c + (dc.look[j] - c) * Math.min(1, 12 / Math.hypot(...dc.look.map((v, m) => v - dc.eye[m])))));
      if (p) {
        g.fillStyle = '#ff4d5a';
        g.beginPath();
        g.arc(p[0], p[1], Math.max(3, (focal / p[2]) * scale * 0.5), 0, 2 * Math.PI);
        g.fill();
        if (q) {
          g.strokeStyle = 'rgba(255,77,90,0.8)';
          g.lineWidth = 1.5;
          g.beginPath();
          g.moveTo(p[0], p[1]);
          g.lineTo(q[0], q[1]);
          g.stroke();
        }
      }
    }

    const f = F[k];
    $('name').textContent = f.formation;
    // One span a figure: on a narrow frame the line breaks between them, not inside one.
    [`t ${(msOf(k) / 1000).toFixed(1)}s`, `settled ${Math.round(f.settled * 100)}%`, `closest ${f.minSep == null ? '-' : `${f.minSep.toFixed(2)} m`}`, `reports ${f.reports}/${n}`, $('info').dataset.note ?? ''].forEach((t, j) => {
      if (infoEls[j].textContent !== t) infoEls[j].textContent = t;
    });
    if (picked >= 0 && $('chase')) {
      $('chase').textContent = cam.chase ? `following d-${picked}: ${f.formation}` : '';
    }
    if ($('follow')) {
      $('follow').style.display = picked >= 0 ? 'inline-block' : 'none';
      $('follow').setAttribute('aria-pressed', String(cam.chase));
      $('follow').classList.toggle('on', cam.chase);
    }
    $('seek').value = String(k);
  }

  // Timeline: a band per formation under the slider (drawn again as frames come).
  const bands = $('bands');
  function drawBands() {
    bands.textContent = '';
    const total = Math.max(1, RUN.expected ?? F.length);
    F.forEach((f, k) => {
      if (k === 0 || F[k - 1].formation !== f.formation) {
        const end = F.findIndex((h, j) => j > k && h.formation !== f.formation);
        const b = document.createElement('div');
        b.className = 'band';
        b.style.left = `${(k / total) * 100}%`;
        b.style.width = `${(((end < 0 ? F.length : end) - k) / total) * 100}%`;
        b.textContent = f.formation;
        b.onclick = () => jump(k);
        bands.appendChild(b);
      }
    });
    $('seek').max = String(Math.max(0, F.length - 1));
  }
  drawBands();
  $('seek').oninput = (e) => {
    jump(Number(e.target.value));
  };
  $('play').onclick = () => {
    playing = !playing;
    $('play').textContent = playing ? 'pause' : 'play';
    if (synced) reanchor();
  };
  $('speed').onchange = (e) => {
    speed = Number(e.target.value);
    if (synced) reanchor();
  };
  $('size').oninput = (e) => {
    scale = Number(e.target.value);
    scaleByHand = true;
  };
  for (const v of Object.keys(views))
    if ($(`v-${v}`))
      $(`v-${v}`).onclick = () => {
        endChase(false);
        views[v]();
      };
  if (!hasDrone && !RUN.live) $('v-camera').style.display = 'none';
  else views.camera();

  // Live: frames come over /frames as the world writes them. The player
  // follows the newest unless you scrub back; "live" brings it to the edge.
  let following = !!RUN.live;
  if (RUN.live) {
    $('live').style.display = '';
    $('live').onclick = () => {
      following = true;
      if (!playing) $('play').click();
    };
    let lastFormation = null;
    const add = (f) => {
      addFrame(f);
      trim();
      if (f.cam) hasDrone = true;
      if (f.formation !== lastFormation || F.length % 25 === 0) drawBands();
      lastFormation = f.formation;
    };
    if (RUN.feed) RUN.feed(add);
    // A page that flies the swarm itself plays it as it flies: no speed to choose.
    if (RUN.feed) $('speed').style.display = 'none';
    const src = RUN.feed ? null : new EventSource('frames');
    if (src) src.onmessage = (e) => add(JSON.parse(e.data));
    src?.addEventListener('end', () => {
      src.close();
      RUN.live = false;
      $('live').textContent = 'ended';
      drawBands();
    });
  } else {
    $('live').style.display = 'none';
  }

  // Directed (--direct): a button per formation. A pick goes to the demo,
  // which sends it into the run; the world plans it from where the drones are.
  if (RUN.direct) {
    const box = $('direct');
    box.style.display = 'flex';
    const say = (what) => {
      $('info').dataset.note = what;
    };
    const send = (url, body) =>
      (RUN.send ? Promise.resolve().then(() => RUN.send(url, body ?? {})) : fetch(url, { method: 'POST', body: JSON.stringify(body ?? {}) }).then((r) => r.json()))
        .then((r) => say(r.ok ? '' : r.error))
        .catch((e) => say(String(e)));
    const buttons = {};
    for (const name of RUN.direct) {
      if (name === 'text') {
        const words = document.createElement('input');
        words.placeholder = 'words, then Enter';
        words.maxLength = 40;
        words.onkeydown = (e) => {
          if (e.key === 'Enter' && words.value.trim()) send('formation', { text: words.value.trim() });
        };
        box.appendChild(words);
        continue;
      }
      const b = document.createElement('button');
      b.textContent = name;
      b.onclick = () => send('formation', { name });
      buttons[name] = b;
      box.appendChild(b);
    }
    const end = document.createElement('button');
    end.textContent = 'end the show';
    end.className = 'end';
    end.onclick = () => send('end');
    box.appendChild(end);
    setInterval(() => {
      const f = F[F.length - 1];
      for (const [name, b] of Object.entries(buttons)) b.classList.toggle('on', !!f && f.formation === name);
      if (!RUN.live) box.style.display = 'none';
    }, 250);
  }

  // A picked drone, by index (-1: none), and the drones as last drawn, to pick from.
  // A page that holds this one (agent-neuron-viz's view pane) is told each pick
  // and may make one: {type: "neuron-select", id} with the drone's neuron id.
  let picked = -1;
  let shown = [];
  // The engine names the drones d-0 ... d-<n-1>, the copies of the counted entry `d`.
  const idOf = (i) => `d-${i}`;
  const indexOf = (id) => (typeof id === 'string' && /^d-\d+$/.test(id) && Number(id.slice(2)) < n ? Number(id.slice(2)) : -1);
  const held = window.parent !== window;
  /** Follow the picked drone: the chase camera, leaving the one in use to come back to. */
  function startChase() {
    if (picked < 0) return;
    if (!cam.chase) before = { ...cam };
    const k = Math.max(0, Math.min(P.length - 1, Math.floor(tau)));
    cam.chaseYaw = sample(k, 0, picked)[3];
    Object.assign(cam, { chase: true, drone: false, spin: false });
  }
  /** Leave the chase camera; `back`: return to the camera it left (false: a view or a drag is taking over). */
  // `tell`: a chase ended here (a drag, Escape, the follow button) is told to the
  // page that holds the player, so its own "follow" ends too; one the page ended is not echoed.
  function endChase(back = true, tell = true) {
    const was = cam.chase;
    if (cam.chase && back && before) Object.assign(cam, before);
    cam.chase = false;
    if (was && tell && held) tellHost({ type: 'follow', id: null });
    before = null;
    if ($('chase')) $('chase').textContent = '';
  }
  function pick(i, tell) {
    picked = i;
    if (i < 0) endChase();
    document.body.dataset.picked = i >= 0 ? idOf(i) : '';
    if (tell && held) tellHost({ type: 'neuron-select', id: i >= 0 ? idOf(i) : null });
  }
  addEventListener('message', (e) => {
    if (!held || e.source !== window.parent || e.origin !== hostOrigin) return;
    const d = e.data;
    if (d?.type === 'neuron-select') pick(d.id === null ? -1 : indexOf(d.id), false);
    else if (d?.type === 'follow') {
      // {type: 'follow', id}: pick that drone and chase it; null (or an id that is no drone) goes back to the camera before.
      const i = d.id === null ? -1 : indexOf(d.id);
      if (i < 0) endChase(true, false);
      else {
        pick(i, false);
        startChase();
      }
    }
    else if (d?.type === 'clock' && !RUN.live && clock.set(d, performance.now())) {
      synced = true;
      playing = clock.playing();
      speed = clock.rate();
      $('play').textContent = playing ? 'pause' : 'play';
    }
  });
  // Listening now (the run's frames are in): the page that holds the player may have spoken while
  // they loaded, so it is asked to say again where the clock is, what is picked and what is followed.
  if (held) tellHost({ type: 'ready' });

  // Drag to orbit, pinch or wheel to come nearer, tap to pick a drone. Any of them takes the camera
  // from the camera drone and from the chase.
  let drag = null;
  let pressed = null;
  let pinch = null;
  const touches = new Map(); // pointer id to [x, y], those down
  const spread = () => Math.hypot(...[0, 1].map((a) => [...touches.values()][0][a] - [...touches.values()][1][a])) || 1;
  const leave = () => {
    endChase(false);
    cam.drone = false;
    cam.auto = false;
  };
  canvas.onpointerdown = (e) => {
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    canvas.setPointerCapture(e.pointerId);
    if (touches.size === 1) {
      drag = [e.clientX, e.clientY];
      pressed = [e.clientX, e.clientY];
    } else if (touches.size === 2) {
      drag = pressed = null;
      pinch = { d: spread(), dist: cam.dist };
    }
  };
  canvas.onpointermove = (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && touches.size === 2) {
      leave();
      cam.dist = Math.max(5, Math.min(size * 8, (pinch.dist * pinch.d) / spread()));
      return;
    }
    if (!drag) return;
    // A finger moves more than a mouse in a tap: 10 px before it is a drag.
    if (pressed && Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > (e.pointerType === 'mouse' ? 4 : 10)) {
      pressed = null;
      cam.spin = false;
      endChase(false);
      cam.drone = false;
    }
    if (pressed) return;
    cam.yaw -= (e.clientX - drag[0]) * 0.005;
    cam.pitch = Math.max(-0.05, Math.min(1.5, cam.pitch + (e.clientY - drag[1]) * 0.005));
    drag = [e.clientX, e.clientY];
  };
  canvas.onpointerup = (e) => {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
    drag = null;
    if (!pressed) return;
    pressed = null;
    // A tap: the nearest drone drawn within 14 px of it (28 for a finger), or none.
    const r = canvas.getBoundingClientRect();
    const x = ((e.clientX - r.left) * W) / r.width;
    const y = ((e.clientY - r.top) * H) / r.height;
    let best = -1;
    let bestD = (e.pointerType === 'mouse' ? 14 : 28) * (W / r.width);
    for (const d of shown) {
      const dd = Math.hypot(d.p[0] - x, d.p[1] - y);
      if (dd < bestD) [best, bestD] = [d.i, dd];
    }
    pick(best, true);
  };
  canvas.onpointercancel = (e) => {
    touches.delete(e.pointerId);
    pinch = drag = pressed = null;
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    leave();
    cam.dist = Math.max(5, Math.min(size * 8, cam.dist * Math.exp(e.deltaY * 0.001)));
  };
  if ($('follow'))
    $('follow').onclick = () => {
      if (cam.chase) endChase();
      else startChase();
    };
  if ($('more')) $('more').onclick = () => $('bar').classList.toggle('open');
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') endChase();
    if (e.key === ' ') $('play').click();
    if (e.key === 'ArrowRight') jump(Math.min(F.length - 1, Math.floor(tau) + 1));
    if (e.key === 'ArrowLeft') jump(Math.max(0, Math.floor(tau) - 1));
  });

  function resize() {
    const r = canvas.getBoundingClientRect();
    // At most 1.5 canvas pixels a CSS pixel: a retina screen's 2 would fill 1.8 times the pixels for little to see.
    const dpr = Math.min(1.5, devicePixelRatio);
    W = canvas.width = Math.round(r.width * dpr);
    H = canvas.height = Math.round(r.height * dpr);
    if (glc) {
      glc.width = W;
      glc.height = H;
    }
  }
  addEventListener('resize', resize);
  resize();

  // A link can open at a moment and a view: #t=<seconds>&view=<audience|side|top|orbit>&size=<n>&paused
  // (and ?view=camera|orbit etc., ?embed=1: no timeline or buttons, the host's are used)
  const want = new URLSearchParams(location.hash.slice(1));
  for (const [key, v] of q) if (!want.has(key)) want.set(key, v);
  if (embed) for (const id of ['bar', 'direct']) $(id).style.display = 'none';
  if (want.has('t') && !RUN.live) tau = Math.max(0, Math.min(F.length - 1, (Number(want.get('t')) * 1000 - msOf(0)) / RUN.tick)); // on the clock's axis, as a clock message's t is
  {
    // Open already framed on that moment's formation.
    const f = fit[Math.floor(tau)] ?? fit.find(Boolean);
    if (f) {
      mid = f.mid.slice();
      size = f.size;
      cam.dist = size * DIST;
    }
  }
  if (views[want.get('view')]) views[want.get('view')]();
  else if (want.has('view')) console.warn(`no view '${want.get('view')}'`);
  if (want.has('size')) {
    $('size').value = String((scale = Number(want.get('size'))));
    scaleByHand = true;
  }
  if (want.has('paused')) $('play').click();

  // Frames a live view plays behind the newest: room for a frame to come late without the drones stopping.
  const LAG = 2;
  let then = performance.now();
  function loop(now) {
    // A frame's time can come before the one the page started with.
    const dt = Math.max(0, Math.min(0.25, (now - then) / 1000));
    then = now;
    if (synced) {
      // Following the host: its anchor, run on at its rate (no wrap at the end: the host seeks).
      playing = clock.playing();
      tau = Math.max(0, Math.min(F.length - 1, ((clock.at(now) - msOf(0)) / RUN.tick)));
    } else if (playing && F.length) {
      const step = (dt * 1000 * speed) / RUN.tick;
      const newest = F.length - 1;
      if (RUN.live && following) {
        // (at the engine's own pace: faster than it, the drones would race to the newest frame and wait there)
        const step = (dt * 1000) / RUN.tick;
        // Live, following: frames come when they come (a tick early, a tick late), so play LAG frames behind the
        // newest, a little faster when further behind and slower when nearer, never past it. Pinned to the edge, a
        // late frame stopped the drones and an early one made them jump.
        const target = newest - LAG;
        if (tau < target - 4) tau = target; // far behind (the page was hidden): catch up at once
        const rate = Math.min(2, Math.max(0.25, 1 + 0.6 * (target - tau)));
        tau = Math.max(0, Math.min(newest, tau + step * rate));
      } else {
        tau += step;
        if (RUN.live && tau > newest) tau = newest;
        else if (!RUN.live && tau >= newest) tau = 0;
      }
    }
    if (RUN.debug) Object.assign(RUN.debug, { tau, sample, frames: P });
    if (cam.spin) cam.yaw += dt * 0.12;
    if (cam.chase && picked >= 0 && F.length) cam.chaseYaw = swarmEase(cam.chaseYaw, sample(Math.max(0, Math.min(P.length - 1, Math.floor(tau))), 0, picked)[3], dt);
    // Ease the camera toward the formation in the air now.
    const f = fit[Math.max(0, Math.min(fit.length - 1, Math.floor(tau)))];
    if (f && cam.auto) {
      const e = Math.min(1, dt * 1.5);
      mid = mid.map((c, a) => c + (f.mid[a] - c) * e);
      size += (f.size - size) * e;
      cam.dist = size * DIST * (cam.spin ? 1.15 : 1);
    }
    if (!scaleByHand && scale !== autoScale()) $('size').value = String((scale = autoScale()));
    const t0 = RUN.debug ? performance.now() : 0;
    draw();
    // (?debug=1: the time a frame's drawing takes on this thread, averaged)
    if (RUN.debug) RUN.debug.drawMs = 0.95 * (RUN.debug.drawMs ?? 0) + 0.05 * (performance.now() - t0);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

if (typeof document !== 'undefined') {
  const url = new URLSearchParams(location.search).get('frames') || 'frames.json.gz';
  if (typeof RUN !== 'undefined') swarmPlayer(RUN);
  else if (document.currentScript?.dataset.self === undefined) {
    // (<script src="viewer.js" data-self>: the page calls swarmPlayer itself, demos/fly)
    // A dark pane over the canvas (embed=1 too, which hides only the bar) until the frames are in.
    const pane = document.createElement('div');
    pane.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:16px;background:#05070d;color:#fff;font:600 18px system-ui,sans-serif;z-index:5';
    pane.textContent = swarmProgress(0, 0);
    document.body.appendChild(pane);
    swarmLoad(url, (got, total) => (pane.textContent = swarmProgress(got, total))).then(
      (run) => {
        pane.remove();
        swarmPlayer(run);
      },
      (e) => {
        pane.textContent = 'The show did not load: ' + String(e.message ?? e);
        document.getElementById('name').textContent = 'the run did not load';
        document.getElementById('info').textContent = String(e.message ?? e);
      },
    );
  }
}
