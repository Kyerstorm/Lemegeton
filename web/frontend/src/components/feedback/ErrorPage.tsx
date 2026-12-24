"use client";

import { useEffect, useRef } from "react";

const ERROR_DOCUMENT = `
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex, follow">
<title>Lemegeton — Application Error</title>
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin: 0; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
  h1, h2, h3, p, ul, ol, figure, dl, dd { margin: 0; padding: 0; }
  ul, ol { list-style: none; }
  a { color: inherit; text-decoration: none; }
  button, input { font: inherit; color: inherit; }
  button { padding: 0; border: 0; background: none; cursor: pointer; }
  svg, canvas { display: block; } [hidden] { display: none !important; }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  :root {
    --spring: linear(0, 0.002 0.5%, 0.009 1%, 0.034 2%, 0.137 4.2%, 0.285 6.5%, 0.781 13.2%, 0.94 16%, 1.02 17.8%, 1.09 19.8%, 1.138 21.8%, 1.162 23.5%, 1.172 24.8%, 1.175 26%, 1.172 27.5%, 1.163 29%, 1.133 32%, 1.061 37.5%, 1.016 41.5%, 0.999 43.5%, 0.985 45.8%, 0.972 49.2%, 0.969 52%, 0.971 55%, 0.997 67.5%, 1.004 74%, 1.005 80.2%, 1);
    --spring-soft: linear(0, 0.006 1.2%, 0.028 2.8%, 0.061 4.2%, 0.104 5.8%, 0.189 8.2%, 0.521 17%, 0.636 20.5%, 0.72 23.5%, 0.787 26.2%, 0.846 29.2%, 0.893 32.2%, 0.938 36%, 0.967 39.5%, 0.989 43.2%, 1.004 47.8%, 1.011 52.5%, 1.013 60.5%, 1.004 82.2%, 1);
    --spring-snap: linear(0, 0.002 0.5%, 0.009 1.2%, 0.029 2.2%, 0.103 4.5%, 0.259 7.8%, 0.616 14.2%, 0.758 17.2%, 0.828 19%, 0.889 20.8%, 0.967 23.5%, 1.005 25.2%, 1.03 26.8%, 1.055 28.7%, 1.069 30.2%, 1.079 32%, 1.084 33.8%, 1.085 35.8%, 1.083 37.5%, 1.074 40.5%, 1.037 48.5%, 1.018 53.2%, 1.004 58%, 0.998 61.5%, 0.994 65.8%, 0.993 71%, 1);
    --spring-t: 1020ms; --soft-t: 700ms; --snap-t: 630ms;
    --out: cubic-bezier(.16, 1, .3, 1); --inout: cubic-bezier(.65, 0, .35, 1);
  }
  
  [data-rise] { opacity: 0; transform: translateY(26px); filter: blur(12px); }
  .ready [data-rise] { opacity: 1; transform: none; filter: none; transition: opacity 900ms var(--out), filter 900ms var(--out), transform var(--soft-t) var(--spring-soft); transition-delay: calc(var(--i, 0) * 90ms + var(--wait, 0ms)); }
  [data-split] .w { display: inline-block; overflow: clip; overflow-clip-margin: .12em; vertical-align: bottom; padding-bottom: .12em; margin-bottom: -.12em; }
  [data-split] .w > span { display: inline-block; transform: translateY(112%) rotate(5deg); transform-origin: 0 100%; }
  .ready [data-split] .w > span { transform: none; transition: transform 1100ms var(--out); transition-delay: calc(var(--n) * 60ms + var(--wait, 0ms)); }
  @media (prefers-reduced-motion: reduce) { [data-rise], [data-split] .w > span { opacity: 1; transform: none; filter: none; transition: none !important; } }
  .glass { color: var(--on); background: color-mix(in oklab, var(--glass) 48%, transparent); -webkit-backdrop-filter: blur(22px) saturate(180%); backdrop-filter: blur(22px) saturate(180%); box-shadow: inset 0 0 0 1px var(--edge), inset 0 1px 0 var(--shine), 0 22px 60px -22px #000c; }
  .seg { position: relative; display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; margin: 0; padding: 3px; border: 0; border-radius: 999px; background: color-mix(in oklab, var(--on) 10%, transparent); min-width: 0; }
  .seg::before { content: ""; position: absolute; inset: 3px auto 3px 3px; width: calc((100% - 6px) / var(--n, 2)); border-radius: 999px; background: var(--on); translate: calc(var(--at, 0) * 100%) 0; transition: translate var(--snap-t) var(--spring-snap); }
  .seg input { position: absolute; opacity: 0; pointer-events: none; }
  .seg label { position: relative; min-width: 56px; padding: 7px 14px; text-align: center; font-size: 14px; font-weight: 600; white-space: nowrap; cursor: pointer; transition: color 300ms; }
  .seg input:checked + label { color: var(--glass); }
  .seg input:focus-visible + label { outline: 2px solid var(--on); outline-offset: 1px; border-radius: 999px; }
  .seg:has(input:nth-of-type(2):checked) { --at: 1; }
  .seg:has(input:nth-of-type(3):checked) { --at: 2; }
  .seg:has(input:nth-of-type(4):checked) { --at: 3; }
  .grain { position: fixed; inset: -64px; z-index: 90; pointer-events: none; background: var(--grain); opacity: .09; mix-blend-mode: overlay; animation: grain 900ms steps(6) infinite; }
  @keyframes grain { to { transform: translate3d(48px, 32px, 0); } }
  @media (prefers-reduced-motion: reduce) { .grain { animation: none; } }
  @property --glow { syntax: '<color>'; inherits: true; initial-value: #a0a0a0; }
  :root { color-scheme: dark; --ink: #f0f0f0; --dim: #f0f0f0a3; --glass: #141414; --on: #f0f0f0; --edge: #ffffff24; --shine: #ffffff30; --glow: #a0a0a0; transition: --glow 700ms; }
  :root:has(#f1:checked) { --glow: #d0d0d0; }
  :root:has(#f2:checked) { --glow: #707070; }
  html, body { height: 100%; }
  body { overflow: hidden; background: #050505; color: var(--ink); font: 16px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI Variable Text", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
  :focus-visible { outline: 2px solid var(--ink); outline-offset: 4px; border-radius: 12px; }
  .stage { position: relative; height: 100svh; min-height: 640px; display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: clamp(20px, 4vw, 70px); padding: 0 clamp(18px, 4vw, 64px); overflow: hidden; }
  .stage::before { content: ""; position: absolute; left: 50%; top: 46%; width: min(120vh, 110vw); aspect-ratio: 1; translate: -50% -50%; background: radial-gradient(closest-side, color-mix(in oklab, var(--glow) 26%, transparent), transparent 72%); pointer-events: none; }
  .stage::after { content: ""; position: absolute; left: 50%; bottom: 7vh; width: min(460px, 70vw); height: 60px; translate: -50% 0; border-radius: 50%; background: var(--glow); filter: blur(40px); opacity: .5; pointer-events: none; }
  .say { position: relative; justify-self: end; max-width: 330px; }
  .eyebrow { display: block; margin-bottom: 12px; color: var(--dim); font: 9px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .16em; text-transform: uppercase; }
  .page-action { display: inline-flex; align-items: center; justify-content: center; min-height: 40px; padding: 8px 16px; border-radius: 999px; font-size: 11px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; }
  .page-action:hover { background: color-mix(in oklab, var(--glass) 68%, white 8%); }
  h1 { font-size: clamp(34px, 3.8vw, 60px); font-weight: 640; line-height: .96; letter-spacing: -.045em; }
  .say p { margin-top: 16px; color: var(--dim); text-wrap: pretty; }
  .side { position: relative; justify-self: start; display: grid; gap: 14px; justify-items: start; }
  .side > p { color: var(--dim); font-size: 14.500px; max-width: 26ch; }
  .dock { display: flex; align-items: center; gap: 12px; padding: 6px 6px 6px 16px; border-radius: 999px; font-size: 14px; }
  .phase-dock { display: grid; gap: 10px; width: min(330px, 100%); padding: 13px; border-radius: 17px; }
  .phase-meta, .phase-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; font: 9px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .13em; text-transform: uppercase; }
  .phase-meta > span:first-child, .phase-foot { color: var(--dim); }
  .phase-state { display: inline-flex; align-items: center; gap: 8px; color: var(--ink); }
  .phase-state::before { content: ""; width: 6px; height: 6px; flex: 0 0 auto; border-radius: 50%; background: var(--glow); box-shadow: 0 0 12px color-mix(in oklab, var(--glow) 80%, transparent); transition: background 700ms, box-shadow 700ms; }
  .phase-seg { width: 100%; --n: 4; }
  .phase-seg label { min-width: 0; padding: 8px 3px; font-size: 10px; letter-spacing: .02em; }
  .phase-foot { font-size: 8px; letter-spacing: .1em; }
  .phase-foot output { color: var(--ink); font-variant-numeric: tabular-nums; }
  .finish-value { min-width: 42px; color: var(--dim); font: 8px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .08em; text-align: center; text-transform: uppercase; }
  .scene { position: relative; z-index: 1; perspective: 1300px; padding: 30px; margin: -30px; touch-action: none; }
  .card { position: relative; display: block; width: min(350px, 76vw, 46vh); aspect-ratio: 5 / 7; transform-style: preserve-3d; transform: rotateX(calc(var(--rx, 0) * 1deg)) rotateY(calc(var(--ry, 0) * 1deg)); cursor: grab; border-radius: 22px; will-change: transform; }
  .card.held { cursor: grabbing; }
  .face { position: absolute; inset: 0; border-radius: 22px; overflow: hidden; backface-visibility: hidden; -webkit-backface-visibility: hidden; background: #080808; box-shadow: inset 0 0 0 1px #ffffff2e, 0 50px 90px -40px #000, 0 0 70px -20px color-mix(in oklab, var(--glow) 60%, transparent); }
  .face canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
  .face.back { transform: rotateY(180deg); display: grid; align-content: space-between; padding: 9%; background: linear-gradient(160deg, #181818, #080808 60%); font-size: 13px; color: var(--dim); }
  .face.back > span:first-child { justify-self: stretch; }
  .face.back b { display: block; color: var(--ink); font-size: 15px; margin-bottom: 6px; }
  .code { width: min(112px, 42%); aspect-ratio: 1; height: auto; padding: 7px; border-radius: 3px; background: #fff; }
  .code-caption { color: var(--dim); font: 8px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: .16em; text-align: center; }
  .face { container-type: inline-size; }
  .type { position: absolute; inset: 0; padding: 7.5%; display: flex; flex-direction: column; justify-content: space-between; pointer-events: none; text-shadow: 0 1px 8px #000a; }
  .type-top { display: flex; justify-content: space-between; font-size: 12.500px; font-weight: 600; }
  .type-title { display: block; font-size: clamp(19px, 8.4cqw, 34px); font-weight: 700; letter-spacing: .16em; text-transform: uppercase; line-height: 1; margin-bottom: 8px; }
  .type-note { display: block; font-size: 12.500px; line-height: 1.45; color: #eeeeee; max-width: 26ch; }
  @media (max-width: 900px) { .stage { grid-template-columns: 1fr; align-content: center; justify-items: center; gap: 22px; text-align: center; }
  .say { justify-self: center; }
  .say p { display: none; }
  h1 { font-size: 30px; }
  .side { justify-self: center; justify-items: center; }
  .side > p { display: none; }
  .card { width: min(310px, 74vw, 42vh); } }
</style>
</head>
<body>
<main class="stage">
  <div class="say" data-rise style="--i:5"><span class="eyebrow" data-rise style="--i:4">APPLICATION / ERROR</span><h1>A signal lost its way.</h1><p>An unexpected error interrupted this page. Retry the request or return to the dashboard.</p></div>
  <div class="scene" id="scene" data-rise style="--i:2">
    <button class="card" id="card" type="button" aria-pressed="false" aria-label="System error ticket. Drag sideways to turn it, press Enter to flip it, or use the arrow keys to tilt it.">
      <span class="face front"><canvas id="foil" aria-hidden="true"></canvas>
        <span class="type"><span class="type-top"><span>Lemegeton / Control</span><span>ERR. 500</span></span><span><span class="type-title">System Signal</span><span class="type-note">An unexpected interruption. Your session remains intact; retry or return to the dashboard.</span></span></span>
      </span>
      <span class="face back"><span><b>Recovery instructions</b>Retry the page. If the interruption continues, use the dashboard link to continue.</span><svg class="code" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 37 37" aria-hidden="true"><rect width="37" height="37" fill="#fff"/><path d="M4 4h7v1H4zM26 4h7v1h-7zM4 5h1v5H4zM10 5h1v5h-1zM26 5h1v5h-1zM32 5h1v5h-1zM4 26h7v1H4zM4 27h1v6H4zM10 27h1v6h-1zM26 26h7v1h-7zM32 27h1v6h-1zM13 13h11v11H13zM16 16h5v5h-5z" fill="#080808"/></svg><span class="code-caption" aria-hidden="true">LEMEGETON / CONTROL</span></span>
    </button>
  </div>
  <div class="side" data-rise style="--i:7">
    <section class="phase-dock glass" aria-label="Sky phase selector">
      <div class="phase-meta"><span>Sky / phase</span><span class="phase-state"><output id="phaseState">DAWN</output></span></div>
      <fieldset class="seg phase-seg" aria-label="Choose the sky phase">
        <input type="radio" name="phase" id="p0" value="0" checked><label for="p0">Dawn</label>
        <input type="radio" name="phase" id="p1" value="1"><label for="p1">Day</label>
        <input type="radio" name="phase" id="p2" value="2"><label for="p2">Dusk</label>
        <input type="radio" name="phase" id="p3" value="3"><label for="p3">Night</label>
      </fieldset>
      <div class="phase-foot"><span>Automatic cycle</span><output id="phaseCountdown">30s</output></div>
    </section>
    <form class="dock glass" aria-label="Foil"><span id="foilLabel">Foil</span>
      <fieldset class="seg" style="--n:3" aria-labelledby="foilLabel"><input type="radio" name="foil" id="f0" value="0" checked><label for="f0">Prism</label><input type="radio" name="foil" id="f1" value="1"><label for="f1">Aurora</label><input type="radio" name="foil" id="f2" value="2"><label for="f2">Gold</label></fieldset>
      <output class="finish-value" id="foilValue" aria-live="polite">Prism</output>
    </form>
    <button class="page-action glass" id="pageAction" type="button" aria-label="Retry this page">RETRY PAGE</button>
    <p>Drag sideways to spin it over. Press Enter to flip it. Use the arrow keys to tilt.</p>
  </div>
</main>
<div class="grain" aria-hidden="true"></div>

<script data-cfasync="false">
(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches, $ = id => document.getElementById(id), card = $('card'), scene = $('scene');

  document.querySelectorAll('[data-split]').forEach(h => {
    let n = 0; const wrap = node => [...node.childNodes].forEach(c => {
      if (c.nodeType === 3) { const f = document.createDocumentFragment(); c.textContent.split(/(\\s+)/).forEach(part => { if (!part.trim()) return f.append(part); const w = document.createElement('span'), s = document.createElement('span'); w.className = 'w'; s.textContent = part; s.style.setProperty('--n', n++); w.append(s); f.append(w); }); c.replaceWith(f); }
      else if (c.nodeType === 1 && c.tagName !== 'BR') wrap(c);
    }); wrap(h);
  });
  requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add('ready')));

  { const c = document.createElement('canvas'), x = c.getContext('2d'), d = x.createImageData(c.width = 128, c.height = 128); for (let i = 0; i < d.data.length; i += 4) { d.data[i] = d.data[i + 1] = d.data[i + 2] = 255 * Math.random(); d.data[i + 3] = 255; } x.putImageData(d, 0, 0); document.documentElement.style.setProperty('--grain', \`url(\${c.toDataURL()})\`); }


  function shader(canvas, frag, { dpr = 1.75, still = false, frame } = {}) {
    const gl = canvas.getContext('webgl', { antialias: false, powerPreference: 'high-performance' }); if (!gl) return null;
    const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const prog = gl.createProgram(); gl.attachShader(prog, make(gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}')); gl.attachShader(prog, make(gl.FRAGMENT_SHADER, 'precision highp float;uniform vec2 uRes;uniform float uTime;' + frag));
    gl.bindAttribLocation(prog, 0, 'p'); gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'Foil shader link failed'); gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const where = {}, loc = n => where[n] ??= gl.getUniformLocation(prog, n), set = (n, ...v) => gl['uniform' + v.length + 'f'](loc(n), ...v);
    let quality = 1, slow = 0, fast = 0, last = 0, time = 0, raf = 0;
    function fit() { const k = Math.min(devicePixelRatio || 1, dpr) * quality, w = Math.max(2, Math.round(canvas.clientWidth * k)), h = Math.max(2, Math.round(canvas.clientHeight * k)); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); } set('uRes', w, h); }
    function draw(now) {
      const dt = Math.min(.05, (now - last) / 1000 || 0); last = now; time += dt;
      if (dt > .024) { fast = 0; if (++slow > 20 && quality > .5) { quality -= .125; slow = 0; } } else if (dt && dt < .0175) { slow = 0; if (++fast > 240 && quality < 1) { quality += .125; fast = 0; } }
      fit(); set('uTime', time); if (frame) frame(set, time, dt); gl.drawArrays(gl.TRIANGLES, 0, 3);
      raf = still ? 0 : requestAnimationFrame(draw);
    }
    let seen = true; const sleep = () => { cancelAnimationFrame(raf); raf = 0; }, wake = () => { if (!raf && seen && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(draw); } };
    document.addEventListener('visibilitychange', () => { if (document.hidden) sleep(); else if (!still) wake(); });
    new IntersectionObserver(es => { seen = es[0].isIntersecting; if (!seen) sleep(); else if (!still) wake(); }).observe(canvas);
    if (still) addEventListener('resize', wake); wake();
    return { gl, prog, set, wake };
  }

  const FRAG = \`
uniform vec2 uTilt; uniform float uFoil; uniform float uPhase;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 hash2(vec2 p){ return vec2(hash(p), hash(p + 17.3)); }

vec3 foil(float t){
  float prism = .48 + .28 * cos(6.2832 * t);
  float aurora = .35 + .22 * sin(6.2832 * t);
  float gold = .58 + .14 * sin(6.2832 * t * 1.5);
  float value = uFoil < 1. ? mix(prism, aurora, uFoil) : mix(aurora, gold, uFoil - 1.);
  return vec3(value);
}
float stars(vec2 uv, float n, float keep){ vec2 g = floor(uv * n), f = fract(uv * n) - .5, o = hash2(g) - .5; float d = length(f - o * .7), radius = .09 * (.4 + hash(g + 3.)); return (1. - smoothstep(0., radius, d)) * step(keep, hash(g + 9.)); }
vec3 phaseTone(float phase){
  if (phase < .5) return vec3(.32);
  if (phase < 1.5) return vec3(.52);
  if (phase < 2.5) return vec3(.25);
  return vec3(.11);
}
void main(){
  vec2 uv = gl_FragCoord.xy / uRes, p = (uv - .5) * vec2(uRes.x / uRes.y, 1.);
  vec3 V = normalize(vec3(-uTilt.x, uTilt.y, 1.)), L = normalize(vec3(.35 - uTilt.x * 1.6, .55 + uTilt.y * 1.6, .75)), H = normalize(L + V);
  vec3 night = mix(vec3(.022), vec3(.05), uv.y);
  float phaseIndex = mod(floor(uPhase), 4.);
  float phaseBlend = smoothstep(0., 1., fract(uPhase));
  vec3 sky = mix(phaseTone(phaseIndex), phaseTone(mod(phaseIndex + 1., 4.)), phaseBlend);
  float horizon = exp(-pow((uv.y - .16) * 3.2, 2.));
  vec3 col = night * (1.15 - dot(p, p)) + sky * horizon * .19;

  float st = stars(p + uTilt * .02, 26., .55) * .5 + stars(p + uTilt * .06 + 3.1, 15., .6) * .8 + stars(p + uTilt * .12 + 7.7, 8., .72) * 1.3;

  vec2 r = p - vec2(.17, .2); float ang = atan(r.y, r.x), dist = length(r), spoke = floor(ang * 5.5 + .5), sa = spoke / 5.5, along = dot(r, vec2(cos(sa), sin(sa))), off = abs(dot(r, vec2(-sin(sa), cos(sa))));
  float lane = hash(vec2(spoke, 4.)), head = fract(lane * 7. + uTilt.x * 1.4 + uTilt.y * .9 + uTime * .03) * .75 + .05;
  float meteor = step(.45, lane) * (1. - smoothstep(0., .006, off)) * smoothstep(head - .22, head, along) * step(along, head) * step(0., along);
  float rings = smoothstep(.55, 1., sin(dist * 150.)) * (1. - smoothstep(.1, .62, dist));
  float strip = smoothstep(.0, .012, uv.y - .285) * smoothstep(.0, .012, .345 - uv.y) * step(.5, fract((p.x + p.y) * 60.));
  float frame = (1. - smoothstep(.012, .018, min(min(uv.x, 1. - uv.x) * uRes.x / uRes.y, min(uv.y, 1. - uv.y)) - .028)) * step(.03, min(min(uv.x, 1. - uv.x) * uRes.x / uRes.y, min(uv.y, 1. - uv.y)) + .012);
  float lit = st + meteor * 2. + rings * .5 + strip * .8 + frame * .55;

  float tone = dot(normalize(r + 1e-4), H.xy) * 2.2 + dist * 1.6 + dot(H.xy, vec2(1.7, 1.1)) * 2.;
  float sweep = smoothstep(.2, 1., .5 + .5 * sin(dot(p, vec2(2.6, 3.4)) + uTilt.x * 10. + uTilt.y * 8.));
  col += foil(tone) * lit * (.1 + 1.5 * sweep) * (.5 + pow(max(H.z, 0.), 6.));

  vec2 gq = uv * vec2(90., 126.), gc = floor(gq); vec3 n = normalize(vec3(hash2(gc) - .5, .9)); float fire = pow(max(dot(n, H), 0.), 240.) * step(.5, hash(gc + 5.)) * (1. - smoothstep(.05, .42, length(fract(gq) - .5 - (hash2(gc + 2.) - .5) * .5)));
  col += mix(vec3(1.), foil(hash(gc) + tone * .3), .6) * fire * 3.2;
  col += vec3(.96) * (pow(max(H.z, 0.), 26.) * .06 + pow(max(dot(normalize(vec3(p * .9, 1.)), H), 0.), 90.) * .5);
  gl_FragColor = vec4(col, 1.);
}\`;
  const s = { rx: 6, ry: -14, vx: 0, vy: 0, tx: 6, ty: -14, turn: 0, foil: 0, want: 0, drag: null, over: false, idle: 0 };
  let S = null; try { S = shader($('foil'), FRAG, { dpr: 2, frame }); } catch (e) { console.error('Holographic foil shader failed; using the CSS fallback.', e); S = null; }
  if (!S) document.querySelector('.front').style.background = 'conic-gradient(from 210deg at 70% 30%, #b8b8b8, #eeeeee, #707070, #d0d0d0, #909090, #b8b8b8)';

  const phaseNames = ['DAWN', 'DAY', 'DUSK', 'NIGHT'];
  const phaseInputs = [...document.querySelectorAll('[name=phase]')];
  const phaseState = $('phaseState');
  const phaseCountdown = $('phaseCountdown');
  let phaseOrigin = performance.now();
  let phaseBase = 0;
  let activePhase = -1;
  let lastPhaseCountdown = -1;

  function choosePhase(index) {
    phaseBase = index;
    phaseOrigin = performance.now();
    activePhase = -1;
    lastPhaseCountdown = -1;
  }

  phaseInputs.forEach(input => input.addEventListener('change', () => {
    if (input.checked) choosePhase(Number(input.value));
  }));
  const fallbackFront = document.querySelector('.front');
  const fallbackSkies = [
    'conic-gradient(from 210deg at 70% 30%, #888888, #c0c0c0, #555555, #999999, #888888)',
    'conic-gradient(from 210deg at 70% 30%, #b8b8b8, #eeeeee, #777777, #c8c8c8, #b8b8b8)',
    'conic-gradient(from 210deg at 70% 30%, #777777, #b0b0b0, #444444, #888888, #777777)',
    'conic-gradient(from 210deg at 70% 30%, #606060, #303030, #141414, #777777, #606060)'
  ];
  let lastFallbackPhase = -1;

  function frame(set, time, dt) {
    s.idle += dt; s.foil += (s.want - s.foil) * Math.min(1, dt * 10);
    if (!s.drag && !s.over && !reduced) { s.tx = 6 + Math.sin(time * .7) * 7; s.ty = s.turn - 14 + Math.sin(time * .5) * 13; }
    if (!s.drag) { s.vx += ((s.tx - s.rx) * 90 - s.vx * 13) * dt; s.vy += ((s.ty - s.ry) * 70 - s.vy * 11) * dt; s.rx += s.vx * dt; s.ry += s.vy * dt; }
    card.style.setProperty('--rx', s.rx.toFixed(2)); card.style.setProperty('--ry', s.ry.toFixed(2));
    const local = ((s.ry + 90) % 360 + 360) % 360 - 90;
    set('uTilt', Math.sin((local > 90 ? local - 180 : local) * .01745), Math.sin(s.rx * .01745));
    set('uFoil', s.foil);
    const now = performance.now();
    const phaseElapsed = Math.max(0, now - phaseOrigin);
    const phaseSlot = Math.floor(phaseElapsed / 30000);
    const phaseProgress = phaseElapsed % 30000;
    const phaseIndex = (phaseBase + phaseSlot) % 4;
    const phaseFade = reduced ? 0 : Math.max(0, Math.min(1, (phaseProgress - 28800) / 1200));
    const easedPhaseFade = phaseFade * phaseFade * (3 - 2 * phaseFade);
    if (phaseIndex !== activePhase) {
      activePhase = phaseIndex;
      phaseInputs.forEach((input, index) => { input.checked = index === phaseIndex; });
      phaseState.textContent = phaseNames[phaseIndex];
    }
    const secondsLeft = Math.ceil((30000 - phaseProgress) / 1000);
    if (secondsLeft !== lastPhaseCountdown) {
      lastPhaseCountdown = secondsLeft;
      phaseCountdown.textContent = secondsLeft + 's';
    }
    set('uPhase', phaseIndex + easedPhaseFade);
    if (!S && phaseIndex !== lastFallbackPhase) {
      lastFallbackPhase = phaseIndex;
      fallbackFront.style.background = fallbackSkies[phaseIndex];
    }
  }
  if (!S) { let last = performance.now(); const loop = now => { frame(() => {}, now / 1000, Math.min(.05, (now - last) / 1000)); last = now; requestAnimationFrame(loop); }; requestAnimationFrame(loop); }

  scene.addEventListener('pointermove', e => {
    const r = scene.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5; s.over = true; s.idle = 0;
    if (s.drag) { const dx = e.clientX - s.drag.x, dt = Math.max(4, e.timeStamp - s.drag.t) / 1000; s.ry += dx * .55; s.vy = s.vy * .5 + dx * .55 / dt * .5; s.rx = -y * 30; s.drag.x = e.clientX; s.drag.t = e.timeStamp; s.drag.far += Math.abs(dx); }
    else { s.tx = -y * 34; s.ty = s.turn + x * 44; }
  });
  scene.addEventListener('pointerleave', () => { s.over = false; });
  card.addEventListener('pointerdown', e => { card.setPointerCapture(e.pointerId); card.classList.add('held'); s.drag = { x: e.clientX, t: e.timeStamp, far: 0 }; s.vy = 0; });
  const settle = () => { s.turn = Math.round((s.ry + s.vy * .18) / 180) * 180; s.ty = s.turn; s.tx = 6; card.setAttribute('aria-pressed', Math.abs(s.turn / 180) % 2 === 1); };
  const drop = e => { if (!s.drag) return; const d = s.drag; s.drag = null; card.classList.remove('held'); if (e.timeStamp - d.t > 90) s.vy = 0; if (d.far < 5 && e.type === 'pointerup') { s.turn += 180; s.ty = s.turn; card.setAttribute('aria-pressed', Math.abs(s.turn / 180) % 2 === 1); } else settle(); };
  card.addEventListener('pointerup', drop); card.addEventListener('pointercancel', drop);
  card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); s.turn += 180; s.ty = s.turn; s.tx = 6; card.setAttribute('aria-pressed', Math.abs(s.turn / 180) % 2 === 1); } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { s.over = true; s.ty += e.key === 'ArrowLeft' ? -12 : 12; } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { s.over = true; s.tx += e.key === 'ArrowUp' ? 8 : -8; } });
  card.addEventListener('blur', () => { s.over = false; });
  const foilNames = ['PRISM', 'AURORA', 'GOLD'];
  document.querySelectorAll('[name=foil]').forEach(n => n.addEventListener('change', () => {
    if (!n.checked) return;
    s.want = Number(n.value);
    $('foilValue').textContent = foilNames[s.want];
  }));
  const pageAction = $('pageAction');
  if (pageAction?.tagName === 'BUTTON') pageAction.addEventListener('click', () => parent.postMessage({ type: 'lemegeton:retry' }, '*'));
})();
</script>
</body>
</html>
`;

export default function ErrorPage({
  reset,
}: {
  reset: () => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      if (event.data?.type === "lemegeton:retry") reset();
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [reset]);

  return (
    <iframe
      ref={frameRef}
      title="Lemegeton — Application Error"
      srcDoc={ERROR_DOCUMENT}
      sandbox="allow-scripts allow-top-navigation-by-user-activation"
      style={{ display: "block", width: "100vw", height: "100svh", border: 0 }}
    >
      This browser cannot display the Lemegeton page.
    </iframe>
  );
}
