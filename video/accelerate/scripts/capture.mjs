// Records the live Cerebr site (https://cerebr.xyz) and the OKX explorer for the demo film.
//   node scripts/capture.mjs                 all clips
//   ONLY=memo,usecases node scripts/capture.mjs   just those (marks/meta are merged)
// Output: .cache/frames/<clip>/ (JPEG screencast + frames.json), .cache/marks.json (event times),
// .cache/meta.json (per clip: element rects in CSS px) and stills in public/stills/.
// scripts/encode.mjs turns the frames into public/footage/<clip>.mp4.
//
// The window is 1600x900 CSS px at device scale 2 (frames 3200x1800). Nothing here writes:
// every clip is a page view, a scroll, a lookup (Exits), or sealing a message in the browser
// with no wallet connected. Nothing is signed or posted, no transaction is sent.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { launch, sleep } from "./cdp.mjs";

const BASE = process.env.BASE || "https://cerebr.xyz";
const ROOT = resolve(new URL("..", import.meta.url).pathname);
const FRAMES = join(ROOT, ".cache/frames");
const STILLS = join(ROOT, "public/stills");
const SCALE = 2;
const VIEW = { w: 1600, h: 900 };
const ONLY = process.env.ONLY?.split(",");
const want = (clip) => !ONLY || ONLY.includes(clip);
mkdirSync(FRAMES, { recursive: true });
mkdirSync(STILLS, { recursive: true });

const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);
const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {});
const marks = readJson(join(ROOT, ".cache/marks.json"));
const meta = readJson(join(ROOT, ".cache/meta.json"));
const mark = (k) => { marks[k] = Date.now() / 1000; log("mark", k); };
const save = () => {
  writeFileSync(join(ROOT, ".cache/marks.json"), JSON.stringify(marks, null, 1));
  writeFileSync(join(ROOT, ".cache/meta.json"), JSON.stringify(meta, null, 1));
};

// A visible pointer (headless Chrome draws none), a click ring and an eased scroll helper.
const OVERLAY = `(() => {
  window.__ease = (el, prop, to, ms) => new Promise((done) => {
    const from = el[prop]; const start = performance.now();
    const f = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => { const p = Math.min(1, (now - start) / ms); el[prop] = from + (to - from) * f(p); if (p < 1) requestAnimationFrame(step); else done(el[prop]); };
    requestAnimationFrame(step);
  });
  if (document.getElementById('__cur')) return;
  const s = document.createElement('style');
  s.textContent = 'html{scroll-behavior:auto!important}#__cur{position:fixed;left:-40px;top:-40px;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;background:rgba(255,255,255,.96);box-shadow:0 0 0 2px rgba(212,255,63,.9),0 4px 16px rgba(0,0,0,.5);z-index:2147483647;pointer-events:none;opacity:0;transition:opacity .3s ease,transform .12s ease-out,left .8s cubic-bezier(.22,1,.36,1),top .8s cubic-bezier(.22,1,.36,1)}#__cur.down{transform:scale(.7)}.__ring{position:fixed;width:48px;height:48px;margin:-24px 0 0 -24px;border-radius:50%;border:2px solid rgba(212,255,63,.95);z-index:2147483646;pointer-events:none;animation:__r .6s ease-out forwards}@keyframes __r{from{transform:scale(.3);opacity:1}to{transform:scale(1.6);opacity:0}}';
  document.head.appendChild(s);
  const c = document.createElement('div'); c.id = '__cur'; document.body.appendChild(c);
})()`;

let b;
const js = (e) => b.js(e);
async function overlay() { await js(OVERLAY); }
async function glide(x, y, settle = 900) {
  await js(`(() => { const k = document.getElementById('__cur'); if (k) { k.style.opacity = '1'; k.style.left = '${x}px'; k.style.top = '${y}px'; } })()`);
  await sleep(820);
  await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await sleep(Math.max(0, settle - 820));
}
async function cursorAt(x, y) {
  await js(`(() => { const k = document.getElementById('__cur'); if (!k) return; const t = k.style.transition; k.style.transition = 'opacity .3s ease'; k.style.left = '${x}px'; k.style.top = '${y}px'; k.offsetWidth; k.style.transition = t; k.style.opacity = '1'; })()`);
}
async function cursorHide() { await js(`(() => { const k = document.getElementById('__cur'); if (k) k.style.opacity = '0'; })()`); }
async function clickAt(x, y) {
  await js(`(() => { const k = document.getElementById('__cur'); k?.classList.add('down'); const r = document.createElement('div'); r.className = '__ring'; r.style.left = '${x}px'; r.style.top = '${y}px'; document.body.appendChild(r); setTimeout(() => { k?.classList.remove('down'); r.remove(); }, 650); })()`);
  await b.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await sleep(90);
  await b.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
}
const centerOf = (finder) => js(`(() => { const e = ${finder}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
const rectOf = async (finder) => { const r = await b.rectOf(finder); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; };
/** Absolute document y of an element's top. */
const docY = (finder) => js(`(() => { const e = ${finder}; return e ? Math.round(e.getBoundingClientRect().top + scrollY) : null; })()`);
const scrollTo = (y, ms) => js(`window.__ease(document.scrollingElement, 'scrollTop', ${y}, ${ms})`);
const parkMouse = () => b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: VIEW.w - 4, y: VIEW.h - 4 });
/** Glide to an element and click it (real mouse events). */
async function press(finder, settle = 700) {
  const p = await centerOf(finder);
  if (!p) throw new Error("press: not found " + finder.slice(0, 90));
  await glide(p.x, p.y, 1000);
  await clickAt(p.x, p.y);
  await sleep(settle);
  return p;
}
/** Types text into the focused field, a key at a time, like a person. */
async function typeText(text, cps = 16) {
  for (const ch of text) {
    await b.send("Input.insertText", { text: ch });
    await sleep(1000 / cps + Math.random() * 30);
  }
}
const byText = (sel, text) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim().replace(/\\s+/g, ' ').startsWith(${JSON.stringify(text)}))`;
const byAria = (sel, label) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => (e.getAttribute('aria-label') || '').startsWith(${JSON.stringify(label)}))`;
const heading = (text) => byText("h1,h2,h3", text);
async function waitFor(cond, ms = 30000, what = cond) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await js(`!!(${cond})`).catch(() => false)) return true; await sleep(400); }
  throw new Error("timed out waiting for " + String(what).slice(0, 120));
}

let stopRec = null;
async function rec(name) {
  const dir = join(FRAMES, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  stopRec = await b.screencast(dir);
  if (meta[name]) meta[name].rects = {};
  mark(`${name}:start`);
}
async function endRec(name) {
  if (!stopRec) return;
  mark(`${name}:end`);
  const frames = await stopRec();
  stopRec = null;
  const span = frames.length > 1 ? frames[frames.length - 1].t - frames[0].t : 0;
  log(`${name}: ${frames.length} frames over ${span.toFixed(1)}s (${(frames.length / Math.max(span, 0.001)).toFixed(1)} fps)`);
}
function setMeta(clip, data) {
  const prev = meta[clip] || {};
  meta[clip] = { deviceScale: SCALE, viewport: VIEW, ...prev, ...data, rects: { ...(prev.rects || {}), ...(data.rects || {}) } };
}
async function still(name, finder) { await b.shot(join(STILLS, `${name}.png`), finder); log("still", name); }

/** Opens a route, waits for it to settle, adds the pointer. */
async function open(url, { settle = 5000 } = {}) {
  await b.goto(url.startsWith("http") ? url : BASE + url, settle);
  await overlay();
  await parkMouse();
}

const secTop = (id) => docY(`document.getElementById(${JSON.stringify(id)})`);
const dismiss = async (...labels) => { for (const l of labels) await js(`(() => { const e = [...document.querySelectorAll('button,a')].find((x) => x.textContent.trim() === ${JSON.stringify(l)}); if (e) e.click(); })()`).catch(() => {}); };

// ---------------------------------------------------------------- clips
const CLIPS = {};
const bodyHas = (re) => `${re}.test(document.body.innerText)`;
const APP = "/app";
const TX = JSON.parse(readFileSync(join(ROOT, "data/onchain.json"), "utf8")).txs;
const main = `(document.querySelector('main') || document.scrollingElement)`;
const scrollMain = (y, ms) => js(`window.__ease(document.scrollingElement, 'scrollTop', ${y}, ${ms})`);
const topOf = (finder) => docY(finder);

/** The landing hero, then the "What's new" section (Rev. B). */
CLIPS.landing = async () => {
  await open("/", { settle: 9000 });
  await waitFor(bodyHas("/39 taped out/"), 30000).catch(() => {});
  setMeta("landing", { url: "cerebr.xyz" });
  await rec("landing");
  await sleep(4500);
  mark("landing.new");
  const y = await secTop("new");
  await scrollTo(Math.max(0, (y ?? 900) - 40), 2600);
  await sleep(4500);
  const y2 = await topOf(heading("Make money")) ?? (y ?? 900) + 600;
  await scrollTo(y2 - 120, 2400);
  await sleep(3500);
  await endRec("landing");
  await still("landing-new");
};

/** CerebrAgent live: decisions, Go / No-Go counts, the latest decision, the feed. */
CLIPS.agent = async () => {
  await open(`${APP}#agent`, { settle: 9000 });
  await waitFor(bodyHas("/LAST DECISION|Last decision/"), 30000).catch(() => {});
  await sleep(1500);
  setMeta("agent", { url: "cerebr.xyz/app#agent", rects: { stats: await rectOf(byText("div,section", "DECISIONS")) } });
  await rec("agent");
  await sleep(5000);
  mark("agent.feed");
  await scrollTo(700, 3000);
  await sleep(4500);
  await endRec("agent");
  await still("agent");
};

/** Proof of Decision on a transaction: paste the hash, Verify, "Verified onchain". */
const verify = (clip, hash) => async () => {
  await open(`${APP}#tools/verify`, { settle: 8000 });
  const input = `document.querySelector('.pod-form input')`;
  await waitFor(input, 20000);
  setMeta(clip, { url: "cerebr.xyz/app#tools/verify", hash, rects: { form: await rectOf(`document.querySelector('.pod-form')`) } });
  await rec(clip);
  await sleep(1200);
  await press(input, 400);
  mark(`${clip}.paste`);
  await b.send("Input.insertText", { text: hash });
  await sleep(900);
  mark(`${clip}.click`);
  await press(byText("button", "Verify"), 300);
  await cursorHide();
  await waitFor(bodyHas("/Verified onchain|Mismatch|Not verifiable|Unverified source/"), 40000);
  mark(`${clip}.result`);
  await sleep(1200);
  setMeta(clip, { rects: { verdict: await rectOf(`document.querySelector('.pod-claims')`) } });
  await scrollTo(330, 2200);
  await sleep(4500);
  await endRec(clip);
  await still(clip);
};
CLIPS.verify_go = verify("verify_go", TX.agentGo.hash);
// Filled in when the owner's writes land (allowed spend, blocked spend, paid ask).
for (const k of ["spendOk", "spendBlocked", "ask"]) if (TX[k]) CLIPS[`verify_${k}`] = verify(`verify_${k}`, TX[k].hash);

/** Policy in plain words: type the rule, see how Cerebr reads it, the guard bits and the circuit. */
CLIPS.policy = async () => {
  await open(`${APP}#tools/policy`, { settle: 8000 });
  await js(`(() => { const c = [...document.querySelectorAll('button.chip')].find((b) => b.textContent.trim() === 'Clear'); c && c.click(); })()`);
  await sleep(800);
  setMeta("policy", { url: "cerebr.xyz/app#tools/policy" });
  await rec("policy");
  await sleep(1000);
  await press(`document.querySelector('textarea')`, 300);
  mark("policy.type");
  await typeText("allow spends up to 5 USDT a day, only to my allowlist", 22);
  mark("policy.typed");
  await cursorHide();
  await sleep(2500);
  const y = await topOf(heading("How Cerebr reads it")) ?? await topOf(byText("div", "HOW CEREBR READS IT"));
  await scrollTo(Math.max(0, (y ?? 500) - 140), 2400);
  mark("policy.bits");
  await sleep(3500);
  await scrollTo(Math.max(0, (y ?? 500) + 300), 2400);
  mark("policy.circuit");
  await sleep(4500);
  await endRec("policy");
  await still("policy");
};

/** The wallet guardrail page: an agent proposes, a policy circuit decides. */
CLIPS.guard = async () => {
  await open(`${APP}#tools/guard`, { settle: 8000 });
  setMeta("guard", { url: "cerebr.xyz/app#tools/guard" });
  await rec("guard");
  await sleep(4000);
  await scrollTo(380, 2600);
  await sleep(4500);
  await endRec("guard");
  await still("guard");
};

/** Models: the list, then model card #8 with a free askView preview (a read). */
CLIPS.models = async () => {
  await open(`${APP}#models`, { settle: 9000 });
  setMeta("models", { url: "cerebr.xyz/app#models" });
  await rec("models");
  await sleep(3500);
  await scrollTo(420, 2600);
  await sleep(3500);
  await endRec("models");
  await still("models");
};
CLIPS.model8 = async () => {
  await open(`${APP}#models/8`, { settle: 9000 });
  setMeta("model8", { url: "cerebr.xyz/app#models/8" });
  await rec("model8");
  await sleep(3000);
  const y = await topOf(byText("div,h3,span", "ASK"));
  await scrollTo(Math.max(0, (y ?? 700) - 160), 2400);
  await sleep(800);
  mark("model8.toggle");
  for (const pin of ["e0", "e1"]) {
    const btn = `[...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(pin)}))`;
    if (await centerOf(btn)) await press(btn, 900);
  }
  await cursorHide();
  mark("model8.answer");
  await sleep(4000);
  await endRec("model8");
  await still("model8");
};

/** Cerebr on DeWEB: the gateway root first (installs the service worker), then the full app served from chain. */
const GW = "https://39-2-275.tapekit.org";
CLIPS.deweb = async () => {
  await open(`${GW}/`, { settle: 14000 });
  setMeta("deweb", { url: "39-2-275.tapekit.org" });
  await rec("deweb");
  await sleep(5000);
  await scrollTo(600, 2600);
  await sleep(2500);
  await endRec("deweb");
  await still("deweb");
};
CLIPS.deweb_app = async () => {
  await open(`${GW}/app#processor`, { settle: 16000 });
  await waitFor(bodyHas("/Processor|TRANSISTORS|Transistors/"), 40000).catch(() => {});
  await sleep(2000);
  setMeta("deweb_app", { url: "39-2-275.tapekit.org/app#processor" });
  await rec("deweb_app");
  await sleep(4500);
  await scrollTo(500, 2600);
  await sleep(3000);
  await endRec("deweb_app");
  await still("deweb_app");
};
/** Model #39: the priced policy circuit (paid after the ask lands). */
const model39 = (clip) => async () => {
  await open(`${APP}#models/39`, { settle: 9000 });
  setMeta(clip, { url: "cerebr.xyz/app#models/39" });
  await rec(clip);
  await sleep(4000);
  mark(`${clip}.price`);
  const y = await topOf(byText("div,h3,span", "ASK"));
  await scrollTo(Math.max(0, (y ?? 700) - 160), 2400);
  await sleep(4000);
  await endRec(clip);
  await still(clip);
};
CLIPS.model39 = model39("model39");
CLIPS.model39_paid = model39("model39_paid");
CLIPS.verify_ask = verify("verify_ask", "0x135edb0fb22bbf1f388c8255a5fb24008e8d5ab06be7929c734652bf3f7b244b");

/** Model bounties: judged by eval(). */
CLIPS.bounties = async () => {
  await open(`${APP}#models/bounties`, { settle: 8000 });
  setMeta("bounties", { url: "cerebr.xyz/app#models/bounties" });
  await rec("bounties");
  await sleep(3500);
  const tab = byText("button", "Post a bounty");
  if (await centerOf(tab)) { await press(tab, 1200); mark("bounties.post"); }
  await cursorHide();
  await scrollTo(380, 2600);
  await sleep(4000);
  await endRec("bounties");
  await still("bounties");
};

/** Brain scan: the whole processor as one chip. */
CLIPS.brain = async () => {
  await open(`${APP}#tools/brain`, { settle: 10000 });
  setMeta("brain", { url: "cerebr.xyz/app#tools/brain" });
  await rec("brain");
  await sleep(1500);
  const rp = byText("button", "Replay recent");
  if (await centerOf(rp)) { await press(rp, 300); mark("brain.replay"); }
  await cursorHide();
  await sleep(9000);
  await endRec("brain");
  await still("brain");
};

/** Circuit Studio: a neuron and its NAND netlist. */
CLIPS.studio = async () => {
  await open(`${APP}#studio`, { settle: 9000 });
  setMeta("studio", { url: "cerebr.xyz/app#studio" });
  await rec("studio");
  await sleep(4000);
  await scrollTo(360, 2600);
  await sleep(4500);
  await endRec("studio");
  await still("studio");
};

/** Developers: the CLI and the x402 pay-per-verdict endpoint. */
CLIPS.dev = async () => {
  await open(`${APP}#tools/dev`, { settle: 8000 });
  setMeta("dev", { url: "cerebr.xyz/app#tools/dev" });
  await rec("dev");
  await sleep(2500);
  const y = await topOf(byText("div", "x402")) ?? await topOf(byText("div,h3", "Pay per"));
  await scrollTo(Math.max(0, (y ?? 900) - 160), 2600);
  mark("dev.x402");
  await sleep(4500);
  await endRec("dev");
  await still("dev");
};

/** OKX explorer pages for the key transactions. */
const scan = (clip, hash, hold = 4500) => async () => {
  const url = `https://www.oklink.com/x-layer/evm/tx/${hash}`;
  await open(url, { settle: 10000 });
  await waitFor(bodyHas("/Success|Block|Confirmed/"), 30000).catch(() => {});
  await sleep(1500);
  setMeta(clip, { url: `oklink.com/x-layer/evm/tx/${hash.slice(0, 10)}…` });
  await rec(clip);
  await sleep(2500);
  await scrollTo(300, 2200);
  await sleep(hold);
  await endRec(clip);
  await still(clip);
};
CLIPS.tx_policy39 = scan("tx_policy39", TX.policy39.hash);
CLIPS.tx_oracle = scan("tx_oracle", TX.oracleDeploy.hash);
CLIPS.tx_go = scan("tx_go", TX.agentGo.hash);

/** Sourcify's record for CerebrOracle: exact match on chain 196. */
CLIPS.sourcify = async () => {
  await open(`https://repo.sourcify.dev/196/${JSON.parse(readFileSync(join(ROOT, "data/onchain.json"), "utf8")).addresses.oracle}`, { settle: 9000 });
  setMeta("sourcify", { url: "repo.sourcify.dev/196/0x3b8D…1109" });
  await rec("sourcify");
  await sleep(4000);
  await scrollTo(300, 2200);
  await sleep(3000);
  await endRec("sourcify");
  await still("sourcify");
};

// ---------------------------------------------------------------- run
const order = Object.keys(CLIPS).filter(want);
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
b = await launch({ width: VIEW.w, height: VIEW.h, extraArgs: [`--force-device-scale-factor=${SCALE}`, "--disable-blink-features=AutomationControlled", `--user-agent=${UA}`] });
await b.send("Network.enable");
await b.send("Network.setUserAgentOverride", { userAgent: UA, platform: "MacIntel" });
await b.send("Page.addScriptToEvaluateOnNewDocument", { source: "Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); try { localStorage.setItem('cerebr.theme', localStorage.getItem('cerebr.theme') || 'dark'); } catch {}" });
await b.send("Emulation.setDeviceMetricsOverride", { width: VIEW.w, height: VIEW.h, deviceScaleFactor: SCALE, mobile: false });
const hardStop = setTimeout(() => { log("HARD TIMEOUT"); b.close(); process.exit(2); }, 2_400_000);
try {
  for (const name of order) {
    log("clip", name);
    try { await CLIPS[name](); } catch (e) { log(`CLIP ${name} FAILED`, e.message); if (stopRec) await endRec(name); }
    save();
  }
} finally {
  save();
  if (b.consoleLines.length) log("console:", b.consoleLines.slice(0, 12).join("\n"));
  clearTimeout(hardStop);
  b.close();
}
