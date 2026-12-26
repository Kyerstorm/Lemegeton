const statusStyles = String.raw`

.status-page {
  position:relative;
  min-height:100svh;
  overflow:hidden;
  background:
    radial-gradient(ellipse at 50% -12%,#252525 0,transparent 52%),
    #080808;
  color:#ededed;
}
.status-page-grid {
  position:absolute;
  inset:0;
  pointer-events:none;
  opacity:.22;
  background-image:url("/brand/texture-grid.svg");
  background-size:112px 112px;
  mask-image:linear-gradient(to bottom,#000 0,transparent 82%);
}
.status-page-shell {
  position:relative;
  width:min(100% - 48px,1120px);
  margin:0 auto;
  padding:28px 0 24px;
}
.status-header,.status-brand,.status-dashboard-link,.status-hero-footer,
.status-refresh-meta,.status-refresh-button,.status-section-heading,
.status-component,.status-component-state,.status-info-title,.status-footer {
  display:flex;
  align-items:center;
}
.status-header {
  justify-content:space-between;
  min-height:48px;
  margin-bottom:62px;
}
.status-public-links {
  display:flex;
  align-items:center;
  gap:17px;
}
.status-guide-link {
  display:inline-flex;
  align-items:center;
  min-height:38px;
  color:#a0a0a0;
  font-size:10px;
  transition:color .18s;
}
.status-guide-link:hover { color:#fff; }
.status-brand {
  gap:11px;
  min-width:0;
}
.status-brand img {
  display:block;
  width:35px;
  height:35px;
  object-fit:contain;
}
.status-brand>span {
  display:grid;
  gap:3px;
}
.status-brand strong {
  color:#f5f5f5;
  font-size:11px;
  font-weight:760;
  letter-spacing:.2em;
}
.status-brand small {
  color:#777;
  font:8px var(--mono);
  letter-spacing:.16em;
}
.status-dashboard-link {
  justify-content:center;
  gap:9px;
  min-height:38px;
  padding:0 13px;
  border:1px solid #343434;
  border-radius:9px;
  color:#bcbcbc;
  font-size:11px;
  transition:background .2s,border-color .2s,color .2s;
}
.status-dashboard-link:hover {
  border-color:#666;
  background:#ffffff08;
  color:#fff;
}
.status-hero {
  position:relative;
  display:flex;
  min-height:310px;
  flex-direction:column;
  justify-content:space-between;
  overflow:hidden;
  padding:36px 38px 23px;
  border:1px solid #393939;
  border-radius:19px;
  background:
    radial-gradient(ellipse at 86% 23%,#ffffff0c,transparent 42%),
    linear-gradient(135deg,#191919 0%,#101010 56%,#0b0b0b 100%);
  box-shadow:0 28px 90px #0008,inset 0 1px 0 #ffffff0b;
  animation:status-enter .7s cubic-bezier(.2,.8,.2,1) both;
}
.status-hero-copy {
  position:relative;
  z-index:2;
  max-width:650px;
}
.status-eyebrow {
  display:flex;
  align-items:center;
  gap:9px;
  margin:0 0 19px;
  color:#9a9a9a;
  font:9px var(--mono);
  letter-spacing:.13em;
}
.status-eyebrow>span:last-child {
  color:#656565;
}
.status-live-dot,.status-state i {
  width:7px;
  height:7px;
  flex:0 0 auto;
  border-radius:50%;
  background:#dedede;
  box-shadow:0 0 0 4px #ffffff10;
}
.status-live-dot {
  animation:status-pulse 2.2s ease-in-out infinite;
}
.status-hero h1 {
  max-width:620px;
  margin:0;
  color:#f4f4f4;
  font-size:clamp(27px,4.7vw,48px);
  font-weight:560;
  letter-spacing:-.065em;
  line-height:1.07;
}
.status-hero-description {
  max-width:540px;
  margin:15px 0 0;
  color:#a2a2a2;
  font-size:13px;
  line-height:1.75;
}
.status-stale-note {
  margin:8px 0 0;
  color:#b0b0b0;
  font-size:11px;
}
.status-hero-art {
  position:absolute;
  top:14px;
  right:4%;
  width:270px;
  height:270px;
  display:grid;
  place-items:center;
  opacity:.78;
  pointer-events:none;
}
.status-orbit {
  position:absolute;
  display:block;
  border:1px solid #ffffff1c;
  border-radius:50%;
}
.status-orbit--outer {
  width:250px;
  height:250px;
  border-style:dashed;
  animation:status-orbit 42s linear infinite;
}
.status-orbit--middle {
  width:184px;
  height:184px;
  border-color:#ffffff24;
  animation:status-orbit-reverse 30s linear infinite;
}
.status-orbit--inner {
  width:112px;
  height:112px;
  border-color:#ffffff30;
  box-shadow:0 0 38px #ffffff0b,inset 0 0 28px #ffffff0a;
  animation:status-breathe 5s ease-in-out infinite;
}
.status-orbit-core {
  position:relative;
  display:grid;
  width:28px;
  height:28px;
  place-items:center;
  border:1px solid #ededed;
  border-radius:50%;
  background:#f1f1f1;
  box-shadow:0 0 28px #ffffff40,0 0 70px #ffffff1c;
}
.status-orbit-core>span {
  width:8px;
  height:8px;
  border-radius:50%;
  background:#111;
}
.status-hero--degraded .status-orbit-core {
  background:#aaa;
  box-shadow:0 0 28px #ffffff25;
}
.status-hero--major_outage .status-orbit-core {
  background:#666;
  box-shadow:0 0 20px #ffffff20;
}
.status-hero--unknown .status-orbit-core {
  background:#333;
  border-color:#777;
  box-shadow:none;
}
.status-hero-footer {
  position:relative;
  z-index:2;
  justify-content:space-between;
  gap:18px;
  min-height:44px;
  padding-top:15px;
  border-top:1px solid #ffffff16;
}
.status-state {
  display:inline-flex;
  align-items:center;
  gap:8px;
  color:#dedede;
  font:9px var(--mono);
  letter-spacing:.045em;
  white-space:nowrap;
}
.status-state i {
  width:6px;
  height:6px;
  box-shadow:none;
}
.status-state--operational i,.status-component-indicator--operational {
  background:#d8d8d8;
}
.status-state--degraded i,.status-component-indicator--degraded {
  background:#999;
}
.status-state--major_outage i,.status-component-indicator--major_outage {
  background:#555;
  outline:1px solid #aaa;
  outline-offset:2px;
}
.status-state--unknown i,.status-component-indicator--unknown {
  background:#424242;
  outline:1px solid #666;
  outline-offset:2px;
}
.status-refresh-meta {
  gap:15px;
  color:#777;
  font:8px var(--mono);
  letter-spacing:.07em;
  text-align:right;
}
.status-refresh-button {
  justify-content:center;
  gap:7px;
  min-height:32px;
  padding:0 10px;
  border:1px solid #414141;
  border-radius:8px;
  background:#ffffff06;
  color:#cfcfcf;
  font:9px var(--mono);
  cursor:pointer;
  transition:background .18s,border-color .18s;
}
.status-refresh-button:hover:not(:disabled) {
  border-color:#777;
  background:#ffffff10;
}
.status-refresh-icon {
  font-size:15px;
  line-height:1;
}
.status-refresh-icon.is-spinning {
  animation:status-spin .8s linear infinite;
}
.status-section {
  margin-top:54px;
}
.status-section-heading {
  justify-content:space-between;
  gap:20px;
  margin-bottom:18px;
}
.status-section-heading .status-eyebrow {
  margin-bottom:8px;
}
.status-section-heading h2,.status-info-title h2 {
  margin:0;
  color:#ededed;
  font-size:21px;
  font-weight:550;
  letter-spacing:-.045em;
}
.status-section-meta {
  color:#666;
  font:8px var(--mono);
  letter-spacing:.12em;
}
.status-component-list {
  overflow:hidden;
  border:1px solid #303030;
  border-radius:13px;
  background:#101010;
}
.status-component {
  gap:15px;
  min-height:76px;
  padding:14px 20px;
  border-bottom:1px solid #252525;
  animation:status-row-enter .5s cubic-bezier(.2,.8,.2,1) both;
}
.status-component:last-child {
  border-bottom:0;
}
.status-component-indicator {
  display:block;
  width:9px;
  height:9px;
  flex:0 0 auto;
  border-radius:50%;
}
.status-component-copy {
  display:grid;
  min-width:0;
  flex:1;
  gap:5px;
}
.status-component-copy strong {
  color:#dedede;
  font-size:12px;
  font-weight:550;
}
.status-component-copy small {
  overflow:hidden;
  color:#777;
  font-size:10px;
  line-height:1.5;
  text-overflow:ellipsis;
}
.status-component-state {
  justify-content:flex-end;
  gap:15px;
  flex:0 0 auto;
}
.status-latency {
  color:#777;
  font:9px var(--mono);
  font-variant-numeric:tabular-nums;
}
.status-component-state .status-state {
  min-width:90px;
  justify-content:flex-end;
  color:#bcbcbc;
}
.status-loading {
  display:grid;
  gap:13px;
  padding:25px 20px;
}
.status-loading-line {
  height:8px;
  max-width:100%;
  border-radius:8px;
  background:linear-gradient(90deg,#222 0%,#383838 45%,#222 90%);
  background-size:200% 100%;
  animation:status-sheen 1.5s linear infinite;
}
.status-loading-line:nth-child(2) { max-width:76%; }
.status-loading-line:nth-child(3) { max-width:88%; }
.status-loading-copy {
  margin-top:3px;
  color:#858585;
  font-size:10px;
}
.status-info-grid {
  display:grid;
  grid-template-columns:repeat(2,minmax(0,1fr));
  gap:14px;
  margin-top:16px;
}
.status-info-card {
  display:flex;
  min-height:190px;
  flex-direction:column;
  padding:21px 22px 17px;
  border:1px solid #303030;
  border-radius:13px;
  background:linear-gradient(145deg,#151515,#0e0e0e);
  transition:border-color .2s,transform .2s;
  animation:status-row-enter .6s cubic-bezier(.2,.8,.2,1) both;
}
.status-info-card:hover {
  border-color:#505050;
  transform:translateY(-2px);
}
.status-info-card .status-eyebrow {
  margin-bottom:15px;
}
.status-info-title {
  justify-content:space-between;
  gap:12px;
}
.status-info-title h2 {
  font-size:17px;
}
.status-info-mark,.status-uptime-value {
  color:#9a9a9a;
  font:13px var(--mono);
}
.status-uptime-value {
  font-size:24px;
  line-height:1;
}
.status-info-card>p:not(.status-eyebrow) {
  max-width:440px;
  margin:12px 0 20px;
  color:#888;
  font-size:11px;
  line-height:1.75;
}
.status-info-foot {
  margin-top:auto;
  padding-top:13px;
  border-top:1px solid #ffffff12;
  color:#686868;
  font:8px var(--mono);
  letter-spacing:.09em;
}
.status-footer {
  justify-content:space-between;
  gap:14px;
  margin-top:57px;
  padding-top:20px;
  border-top:1px solid #ffffff18;
  color:#686868;
  font:8px var(--mono);
  letter-spacing:.09em;
}
.status-footer a {
  color:#aaa;
  transition:color .2s;
}
.status-footer a:hover { color:#fff; }
@keyframes status-enter {
  from { opacity:0; transform:translateY(12px); }
  to { opacity:1; transform:translateY(0); }
}
@keyframes status-row-enter {
  from { opacity:0; transform:translateY(7px); }
  to { opacity:1; transform:translateY(0); }
}
@keyframes status-pulse {
  0%,100% { opacity:1; box-shadow:0 0 0 4px #ffffff10,0 0 18px #ffffff33; }
  50% { opacity:.45; box-shadow:0 0 0 7px #ffffff05,0 0 5px #ffffff15; }
}
@keyframes status-orbit { to { transform:rotate(360deg); } }
@keyframes status-orbit-reverse { to { transform:rotate(-360deg); } }
@keyframes status-breathe {
  0%,100% { transform:scale(.96); opacity:.7; }
  50% { transform:scale(1.04); opacity:1; }
}
@keyframes status-spin { to { transform:rotate(360deg); } }
@keyframes status-sheen { to { background-position:-200% 0; } }
@media (max-width:760px) {
  .status-page-shell {
    width:min(100% - 32px,1120px);
    padding-top:17px;
  }
  .status-header { margin-bottom:35px; }
  .status-public-links { gap:10px; }
  .status-guide-link { font-size:9px; }
  .status-hero {
    min-height:300px;
    padding:27px 22px 18px;
  }
  .status-hero-art {
    top:28px;
    right:-70px;
    opacity:.38;
    transform:scale(.82);
  }
  .status-hero-copy { max-width:100%; }
  .status-hero h1 {
    max-width:470px;
    font-size:clamp(28px,7.4vw,42px);
  }
  .status-hero-description { max-width:390px; }
  .status-hero-footer {
    align-items:flex-start;
    flex-direction:column;
    gap:12px;
  }
  .status-refresh-meta {
    width:100%;
    justify-content:space-between;
    text-align:left;
  }
  .status-section { margin-top:39px; }
  .status-component { padding:13px 14px; gap:11px; }
  .status-component-state { flex-direction:column; align-items:flex-end; gap:6px; }
  .status-component-state .status-state { min-width:0; }
  .status-info-grid { grid-template-columns:1fr; }
  .status-info-card { min-height:165px; }
  .status-footer { align-items:flex-start; flex-wrap:wrap; }
  .status-footer span:nth-child(2) { order:3; width:100%; }
}
@media (max-width:430px) {
  .status-brand strong { font-size:10px; }
  .status-brand small { font-size:7px; }
  .status-dashboard-link { min-height:34px; padding:0 9px; font-size:10px; }
  .status-hero { min-height:320px; }
  .status-refresh-meta>span { max-width:65%; line-height:1.6; }
  .status-component-copy small { max-width:195px; }
  .status-latency { display:none; }
  .status-section-heading h2 { font-size:19px; }
}
@media (orientation:landscape) and (max-height:520px) {
  .status-page-shell {
    padding-top:12px;
    padding-bottom:14px;
  }
  .status-header {
    min-height:38px;
    margin-bottom:20px;
  }
  .status-hero {
    min-height:0;
    padding:22px 26px 14px;
  }
  .status-hero-art {
    top:-24px;
    right:3%;
    opacity:.32;
    transform:scale(.72);
  }
  .status-section {
    margin-top:25px;
  }
  .status-component {
    min-height:62px;
    padding:10px 16px;
  }
  .status-info-card {
    min-height:145px;
  }
  .status-footer {
    margin-top:28px;
  }
}
@media (prefers-reduced-motion:reduce) {
  .status-page *, .status-page *::before, .status-page *::after {
    scroll-behavior:auto !important;
    animation-duration:.01ms !important;
    animation-iteration-count:1 !important;
    transition-duration:.01ms !important;
  }
  .status-info-card:hover { transform:none; }
}

.status-empty {
  display:flex;
  align-items:center;
  justify-content:center;
  flex-wrap:wrap;
  gap:12px;
  min-height:126px;
  padding:22px;
  text-align:center;
}
.status-empty p {
  margin:0;
  color:#a0a0a0;
  font-size:11px;
  line-height:1.6;
}

`;

export function StatusStyles() {
  return <style>{statusStyles}</style>;
}
