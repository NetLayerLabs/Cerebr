import React from "react";
import { AbsoluteFill, Img, interpolate, spring, staticFile, useCurrentFrame } from "remotion";
import { evolvePath } from "@remotion/paths";
import { mono, sans } from "../theme";
import { clamp } from "./motion";

/**
 * Cerebr's film kit. Two grounds that cut on the word (the app's ink-black silicon and its
 * printed-datasheet off-white), one short sentence per shot, plain panels, and Cerebr's lime only
 * where a neuron fires or a decision is verified. Red appears only on a blocked spend.
 */
export const K = {
  black: "#0a0b0d",
  white: "#f5f4ef",
  ink: "#ecedee",
  inkDark: "#111214",
  gray: "#6b7079",
  grayDark: "#9a9ea5",
  panel: "#121418",
  panelLine: "#23262b",
  panelLight: "#fdfdfa",
  panelLightLine: "#e2e1da",
  lime: "#d4ff3f",
  limeInk: "#4a6400",
  olive: "#5b7a0b",
  red: "#ff6159",
  redInk: "#c0261d",
};
export type Mode = "dark" | "light";
export const ON = (m: Mode) =>
  m === "dark"
    ? { bg: K.black, fg: K.ink, dim: K.gray, panel: K.panel, line: K.panelLine, ok: K.lime, bad: K.red, sub: "#9ba1a9" }
    : { bg: K.white, fg: K.inkDark, dim: K.grayDark, panel: K.panelLight, line: K.panelLightLine, ok: K.limeInk, bad: K.redInk, sub: "#4d525a" };

const out4 = (t: number) => 1 - Math.pow(1 - t, 4);
export const ease = (f: number, a: number, d = 18) => interpolate(f, [a, a + d], [0, 1], { ...clamp, easing: out4 });
export const springAt = (f: number, at: number, damping = 16, stiffness = 140) => spring({ frame: f - at, fps: 30, config: { damping, stiffness, mass: 0.8 } });

/** A shot: shown for local frames [from, to). Hard cut. */
export const Shot: React.FC<{ from: number; to?: number; mode: Mode; children: React.ReactNode }> = ({ from, to, mode, children }) => {
  const f = useCurrentFrame();
  if (f < from || (to != null && f >= to)) return null;
  return <AbsoluteFill style={{ background: ON(mode).bg, color: ON(mode).fg, fontFamily: sans, overflow: "hidden" }}>{children}</AbsoluteFill>;
};

/** One sentence. Words arrive grey and fill to ink as they are spoken (`times` = local frame per word). */
export const Line: React.FC<{ text: string; at: number; every?: number; times?: number[]; mode: Mode; size?: number; x?: number | "center"; y: number; width?: number; accent?: Record<string, "ok" | "bad">; align?: "left" | "center" }> = ({ text, at, every = 5, times, mode, size = 56, x = "center", y, width = 1500, accent = {}, align }) => {
  const f = useCurrentFrame();
  const c = ON(mode);
  const words = text.split(" ");
  const center = x === "center";
  const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9$%'-]/g, "");
  const acc = Object.fromEntries(Object.entries(accent).map(([k, v]) => [norm(k), v === "ok" ? c.ok : c.bad]));
  return (
    <div style={{ position: "absolute", left: center ? (1920 - width) / 2 : x, top: y, width, textAlign: align ?? (center ? "center" : "left"), fontFamily: sans, fontWeight: 400, fontSize: size, letterSpacing: "-0.025em", lineHeight: 1.16 }}>
      {words.map((w, i) => {
        const t = times?.[i] ?? at + i * every;
        const p = ease(f, t - 6, 10);
        const fill = ease(f, t, 8);
        const a = acc[norm(w)];
        return (
          <span key={i} style={{ display: "inline-block", marginRight: "0.25em", opacity: p, transform: `translateY(${(1 - p) * 10}px)`, color: fill < 1 ? mix(c.dim, a ?? c.fg, fill) : a ?? c.fg }}>{w}</span>
        );
      })}
    </div>
  );
};
export function mix(a: string, b: string, t: number) {
  const h = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const [x, y] = [h(a), h(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(",")})`;
}

/** Small mono label. */
export const Meta: React.FC<{ children: React.ReactNode; mode: Mode; style?: React.CSSProperties; at?: number }> = ({ children, mode, style, at }) => {
  const f = useCurrentFrame();
  const o = at == null ? 1 : ease(f, at, 14);
  return <div style={{ fontFamily: mono, fontSize: 21, letterSpacing: "0.01em", color: ON(mode).dim, opacity: o, ...style }}>{children}</div>;
};

/** A plain panel, like a product window: title, optional meta and progress, rows. */
export const Panel: React.FC<{ mode: Mode; x: number; y: number; w: number; at: number; title: React.ReactNode; meta?: string; progress?: number; children?: React.ReactNode; h?: number }> = ({ mode, x, y, w, at, title, meta, progress, children, h }) => {
  const f = useCurrentFrame();
  const c = ON(mode);
  const p = springAt(f, at, 18, 160);
  return (
    <div style={{ position: "absolute", left: x, top: y, width: w, minHeight: h, borderRadius: 20, background: c.panel, boxShadow: mode === "dark" ? `0 0 0 1px ${c.line}` : `0 0 0 1px ${c.line}, 0 30px 60px rgba(0,0,0,0.06)`, opacity: Math.min(1, p * 1.5), transform: `translateY(${(1 - p) * 24}px) scale(${0.97 + 0.03 * p})`, padding: "24px 30px 20px" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 16 }}>
        <div style={{ fontSize: 30, letterSpacing: "-0.01em", color: c.fg, flex: 1 }}>{title}</div>
        {meta ? <span style={{ fontFamily: mono, fontSize: 20, color: c.dim }}>{meta}</span> : null}
      </div>
      {progress != null ? (
        <div style={{ marginTop: 16, height: 6, borderRadius: 3, background: mode === "dark" ? "#23262b" : "#e7e6df" }}>
          <div style={{ height: 6, borderRadius: 3, width: `${Math.max(0, Math.min(1, progress)) * 100}%`, background: c.fg }} />
        </div>
      ) : null}
      <div style={{ marginTop: 8 }}>{children}</div>
    </div>
  );
};

export type RowState = "ok" | "no" | "wait" | "none";
/** A checklist row: state icon, label, value. Appears at `at`, its state lands at `done`. */
export const Row: React.FC<{ mode: Mode; at: number; done?: number; state?: RowState; label: React.ReactNode; value?: React.ReactNode; strong?: boolean }> = ({ mode, at, done, state = "ok", label, value, strong }) => {
  const f = useCurrentFrame();
  const c = ON(mode);
  const p = ease(f, at - 4, 12);
  const d = done ?? at + 10;
  const s: RowState = f >= d ? state : "wait";
  const col = s === "ok" ? c.fg : s === "no" ? c.bad : c.dim;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 16, padding: "15px 0", opacity: p, transform: `translateY(${(1 - p) * 8}px)`, borderTop: `1px solid ${c.line}` }}>
      <div style={{ width: 26, height: 26, display: "flex", alignItems: "center", justifyContent: "center" }}>
        {s === "wait" ? (
          <svg width={24} height={24} viewBox="0 0 24 24" style={{ transform: `rotate(${(f * 12) % 360}deg)` }}><circle cx={12} cy={12} r={9} fill="none" stroke={c.dim} strokeWidth={2.2} strokeDasharray="38 60" strokeLinecap="round" /></svg>
        ) : s === "none" ? null : (
          <svg width={26} height={26} viewBox="0 0 26 26" style={{ transform: `scale(${0.6 + 0.4 * ease(f, d, 8)})` }}>
            <circle cx={13} cy={13} r={12} fill={col} />
            {s === "ok" ? <path d="M7.5 13.5l3.6 3.4L18.8 9" stroke={c.bg} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" /> : null}
            {s === "no" ? <path d="M8.5 8.5l9 9M17.5 8.5l-9 9" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" /> : null}
          </svg>
        )}
      </div>
      <div style={{ flex: 1, fontSize: 28, color: strong ? c.fg : mix(c.dim, c.fg, 0.78) }}>{label}</div>
      {value != null ? <div style={{ fontFamily: mono, fontSize: 24, color: f >= d ? (s === "no" ? c.bad : c.fg) : c.dim }}>{value}</div> : null}
    </div>
  );
};

/** Split-flap counter. Each digit flips through to its target. */
export const Flap: React.FC<{ value: string; at: number; mode: Mode; size?: number; x: number | "center"; y: number; stagger?: number; spinFrames?: number; tone?: "ok" | "bad" }> = ({ value, at, mode, size = 120, x, y, stagger = 2, spinFrames = 18, tone }) => {
  const f = useCurrentFrame();
  const c = ON(mode);
  const chars = value.split("");
  const cw = size * 0.72, chH = size * 1.12, g = size * 0.08;
  const width = chars.reduce((n, ch) => n + (/[0-9A-Z]/.test(ch) ? cw + g : size * 0.3 + g), 0);
  const left = x === "center" ? (1920 - width) / 2 : x;
  const tileBg = tone ? (tone === "ok" ? K.lime : c.bad) : mode === "dark" ? K.ink : K.inkDark;
  const tileFg = tone ? (tone === "ok" ? K.inkDark : "#fff") : mode === "dark" ? K.inkDark : K.ink;
  return (
    <div style={{ position: "absolute", left, top: y, height: chH, display: "flex", alignItems: "center" }}>
      {chars.map((ch, i) => {
        const isTile = /[0-9A-Z]/.test(ch);
        const t0 = at + i * stagger;
        const settled = f >= t0 + spinFrames;
        const pool = /[0-9]/.test(ch) ? "0123456789" : "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
        const shown = f < t0 ? (isTile ? pool[0] : ch) : settled ? ch : isTile ? pool[Math.floor((f - t0) * 1.6 + i * 3) % pool.length] : ch;
        const flip = isTile && f >= t0 && !settled ? ((f - t0) % 3) / 3 : 0;
        return isTile ? (
          <div key={i} style={{ position: "relative", width: cw, height: chH, marginRight: g, borderRadius: size * 0.1, background: settled ? tileBg : mode === "dark" ? K.ink : K.inkDark, color: settled ? tileFg : mode === "dark" ? K.inkDark : K.ink, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: mono, fontWeight: 500, fontSize: size * 0.8, opacity: ease(f, at - 8 + i * stagger, 10), overflow: "hidden" }}>
            <span style={{ transform: `scaleY(${1 - flip * 0.6})` }}>{shown}</span>
            <div style={{ position: "absolute", left: 0, right: 0, top: "50%", height: Math.max(1, size * 0.022), background: "rgba(0,0,0,0.16)" }} />
          </div>
        ) : (
          <div key={i} style={{ width: size * 0.3, marginRight: g, textAlign: "center", fontFamily: mono, fontSize: size * 0.8, color: c.fg, opacity: ease(f, at + i * stagger, 10) }}>{ch}</div>
        );
      })}
    </div>
  );
};

/** A rubber stamp that comes down, presses and lifts to leave its ink. */
export const StampPress: React.FC<{ at: number; text: string; color: string; x: number; y: number; size?: number; rot?: number }> = ({ at, text, color, x, y, size = 54, rot = -7 }) => {
  const f = useCurrentFrame();
  const down = interpolate(f, [at - 14, at], [1, 0], { ...clamp, easing: (t) => t * t });
  const lift = interpolate(f, [at + 6, at + 22], [0, 1], { ...clamp, easing: out4 });
  const ink = f >= at ? 1 : 0;
  const squash = f >= at && f < at + 6 ? 0.94 : 1;
  const w = text.length * size * 0.72 + size * 1.1, h = size * 1.6;
  const off = (down + lift) * -320;
  const show = f >= at - 14 && lift < 1;
  return (
    <div style={{ position: "absolute", left: x - w / 2, top: y - h / 2, width: w, height: h }}>
      <div style={{ position: "absolute", inset: 0, transform: `rotate(${rot}deg)`, opacity: ink * 0.92, border: `${size * 0.1}px solid ${color}`, borderRadius: size * 0.16, color, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: mono, fontWeight: 600, fontSize: size, letterSpacing: "0.12em" }}>{text}</div>
      {show ? (
        <div style={{ position: "absolute", left: 0, top: off, width: w, height: h, transform: `rotate(${rot}deg) scaleY(${squash})`, transformOrigin: "50% 100%" }}>
          <div style={{ position: "absolute", left: w * 0.38, top: -h * 1.05, width: w * 0.24, height: h * 0.9, borderRadius: 8, background: "#d9d8d2" }} />
          <div style={{ position: "absolute", left: w * 0.3, top: -h * 1.35, width: w * 0.4, height: h * 0.42, borderRadius: h, background: "#efeee8" }} />
          <div style={{ position: "absolute", left: -6, top: -h * 0.28, width: w + 12, height: h * 0.42, borderRadius: 10, background: "#e9e8e2", boxShadow: "0 8px 20px rgba(0,0,0,0.35)" }} />
          <div style={{ position: "absolute", inset: 0, borderRadius: size * 0.16, background: color, opacity: 0.85 }} />
        </div>
      ) : null}
    </div>
  );
};

/** A logo in a neutral rounded tile. */
export const Tile: React.FC<{ src: string; size?: number; mode: Mode; style?: React.CSSProperties; logoH?: number }> = ({ src, size = 84, mode, style, logoH }) => (
  <div style={{ width: size, height: size, borderRadius: size * 0.26, background: mode === "dark" ? "#121418" : "#ffffff", boxShadow: mode === "dark" ? "0 0 0 1px #23262b" : "0 0 0 1px #e2e1da", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", ...style }}>
    <Img src={staticFile(src)} style={{ height: logoH ?? size, width: "auto", objectFit: "contain" }} />
  </div>
);

/** Pill: a short mono tag. */
export const Pill: React.FC<{ mode: Mode; children: React.ReactNode; style?: React.CSSProperties; tone?: "ok" | "bad" }> = ({ mode, children, style, tone }) => {
  const c = ON(mode);
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 10, padding: "9px 18px", borderRadius: 999, fontFamily: mono, fontSize: 20, background: tone ? (tone === "ok" ? K.lime : c.bad) : c.panel, color: tone ? (tone === "ok" ? K.inkDark : "#fff") : c.fg, boxShadow: tone ? "none" : `0 0 0 1px ${c.line}`, ...style }}>{children}</span>
  );
};

/** A label set under an illustration: anything drawn rather than recorded says so. */
export const Illustration: React.FC<{ mode: Mode; x?: number; y?: number }> = ({ mode, x = 60, y = 1020 }) => (
  <div style={{ position: "absolute", left: x, top: y, fontFamily: mono, fontSize: 16, letterSpacing: "0.08em", color: ON(mode).dim, textTransform: "uppercase" }}>illustration</div>
);


// ---------------------------------------------------------------- Cerebr's own objects

/** The chip mark's geometry (app/public/brand), on a 100-unit grid: die, "E" bus, rails, pads. */
const FRAME = "M14.8 14.8 H85.2 V85.2 H14.8 Z";
const SPINE = "M38 32.9 H26.8 V64.8 H38";
const STUBS = ["M26.8 45.5 H42.2", "M26.8 52.7 H42.2"];
const RAILS = ["M38 26.5 H68", "M38 32.9 H68", "M38 64.8 H68", "M38 71.2 H68"];
const PADS = [[31.3, 23.1], [67.8, 23.1], [31.3, 61.4], [67.8, 61.4]] as const;

export type Pin = 0 | 1;
/**
 * The character: a neuron as a die. It is the frame of Cerebr's chip mark with input pins on the
 * left, one soma in the middle and an output pin on the right. Inputs light up as they read 1; the
 * soma fills lime when the neuron fires (a Go, an approved spend, a verified replay); it rings red
 * when it refuses. `morph` 0..1 turns it into the chip mark itself: the soma gives way to the mark's
 * bus, rails and pads, drawn in.
 *   pins: the input bits · pinsAt: when each pin lights · fire: frame the soma fills · refuse: frame it rings red
 */
export const Die: React.FC<{
  x: number; y: number; size: number; mode: Mode; at?: number;
  pins?: Pin[]; pinsAt?: number[]; labels?: string[]; weights?: string[]; threshold?: string;
  fire?: number; refuse?: number; morph?: number; dim?: boolean; markInk?: string;
}> = ({ x, y, size, mode, at = -100, pins = [0, 0, 0], pinsAt, labels, weights, threshold, fire, refuse, morph = 0, dim, markInk }) => {
  const f = useCurrentFrame();
  const c = ON(mode);
  const appear = springAt(f, at, 16, 150);
  const n = pins.length;
  const ys = pins.map((_, i) => (n === 1 ? 50 : 30 + (40 * i) / (n - 1)));
  const fired = fire != null ? ease(f, fire, 10) : 0;
  const refused = refuse != null ? ease(f, refuse, 10) : 0;
  const breathe = 1 + Math.sin(f / 16) * 0.025;
  const m = Math.max(0, Math.min(1, morph));
  const ink = markInk ?? (mode === "dark" ? K.lime : K.olive);
  const frameCol = m > 0 ? mix(c.fg, ink, m) : c.fg;
  const seg = (a: number, b: number) => interpolate(m, [a, b], [0, 1], { ...clamp, easing: (t) => 1 - Math.pow(1 - t, 3) });
  const st = (d: string, q: number, w: number) => {
    const e = evolvePath(q, d);
    return <path key={d} d={d} fill="none" stroke={ink} strokeWidth={w} strokeLinejoin="round" strokeDasharray={e.strokeDasharray} strokeDashoffset={e.strokeDashoffset} />;
  };
  const somaR = 13 * breathe * (1 - m) * (0.6 + 0.4 * appear);
  const outCol = refused > 0 ? c.bad : fired > 0 ? (mode === "dark" ? K.lime : K.limeInk) : c.dim;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" style={{ position: "absolute", left: x - size / 2, top: y - size / 2, overflow: "visible", opacity: Math.min(1, appear * 1.4) * (dim ? 0.5 : 1) }}>
      <path d={FRAME} fill="none" stroke={frameCol} strokeWidth={3.4 + 1.2 * m} strokeLinejoin="round" />
      {pins.map((v, i) => {
        const lit = v === 1 && (pinsAt ? f >= pinsAt[i] : f >= at + 10 + i * 4);
        const lp = pinsAt ? ease(f, pinsAt[i], 8) : 1;
        const col = lit ? mix(c.dim, c.fg, lp) : c.dim;
        const o = 1 - m;
        return (
          <g key={i} opacity={o}>
            <line x1={-6} y1={ys[i]} x2={14.8} y2={ys[i]} stroke={col} strokeWidth={3} />
            <rect x={-10} y={ys[i] - 3.4} width={6.8} height={6.8} rx={1} fill={lit ? col : "none"} stroke={col} strokeWidth={1.6} />
            {labels?.[i] ? <text x={-14} y={ys[i] + 2.4} textAnchor="end" fontFamily={mono} fontSize={6.4} fill={lit ? c.fg : c.dim}>{labels[i]}</text> : null}
            {weights?.[i] ? <text x={19} y={ys[i] + 2.2} fontFamily={mono} fontSize={6} fill={c.sub}>{weights[i]}</text> : null}
          </g>
        );
      })}
      <g opacity={1 - m}>
        <line x1={85.2} y1={50} x2={106} y2={50} stroke={outCol} strokeWidth={3} />
        <circle cx={50} cy={50} r={Math.max(0, somaR)} fill={fired > 0 && refused === 0 ? K.lime : "none"} fillOpacity={fired} stroke={refused > 0 ? c.bad : c.fg} strokeWidth={3.2} />
        {threshold ? <text x={50} y={74} textAnchor="middle" fontFamily={mono} fontSize={6.4} fill={c.sub}>{threshold}</text> : null}
      </g>
      {m > 0 ? (
        <g>
          {st(SPINE, seg(0.1, 0.55), 4.6)}
          {STUBS.map((d, i) => st(d, seg(0.3 + i * 0.06, 0.65 + i * 0.06), 4.6))}
          {RAILS.map((d, i) => st(d, seg(0.4 + (i % 2) * 0.05, 0.85 + (i % 2) * 0.05), 4))}
          {PADS.map(([px, py], i) => {
            const q = seg(0.6 + i * 0.05, 0.9 + i * 0.025);
            return <rect key={i} x={px + 3.4 * (1 - q)} y={py + 6.5 * (1 - q)} width={6.8 * q} height={13 * q} rx={1.3} fill={ink} />;
          })}
        </g>
      ) : null}
    </svg>
  );
};

/** Cerebr's lockup as shipped in app/public/brand (unaltered PNG): mark, CEREBR, "CRB-1 // NEURAL PROCESSOR". */
export const Lockup: React.FC<{ x: number | "center"; y: number; h: number; mode: Mode; at: number }> = ({ x, y, h, mode, at }) => {
  const f = useCurrentFrame();
  const p = ease(f, at, 18);
  const w = h * (631 / 128);
  const left = x === "center" ? 960 - w / 2 : x;
  return (
    <Img src={staticFile(`brand/cerebr-lockup-${mode}-128.png`)} style={{ position: "absolute", left, top: y, height: h, width: w, opacity: p, transform: `translateY(${(1 - p) * 10}px)` }} />
  );
};

/** Input or output bits as the app draws them: one cell per pin, pin 0 first. */
export const Bits: React.FC<{ bits: Pin[]; at: number; mode: Mode; x: number; y: number; size?: number; label?: string; tone?: "ok" }> = ({ bits, at, mode, x, y, size = 64, label, tone }) => {
  const f = useCurrentFrame();
  const c = ON(mode);
  return (
    <div style={{ position: "absolute", left: x, top: y, display: "flex", alignItems: "center", gap: size * 0.18 }}>
      {label ? <span style={{ fontFamily: mono, fontSize: size * 0.34, color: c.dim, marginRight: size * 0.12 }}>{label}</span> : null}
      {bits.map((b, i) => {
        const p = springAt(f, at + i * 3, 15, 170);
        const on = b === 1;
        const bg = on ? (tone === "ok" ? K.lime : c.fg) : "transparent";
        return (
          <div key={i} style={{ width: size, height: size, borderRadius: size * 0.12, border: `2px solid ${on ? bg : c.dim}`, background: bg, color: on ? (tone === "ok" ? K.inkDark : c.bg) : c.dim, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: mono, fontSize: size * 0.5, opacity: Math.min(1, p * 1.3), transform: `scale(${0.8 + 0.2 * Math.min(1, p)})` }}>{b}</div>
        );
      })}
    </div>
  );
};

/** A centred mono caption under an object: where a number comes from. */
export const Source: React.FC<{ mode: Mode; at: number; y: number; children: React.ReactNode }> = ({ mode, at, y, children }) => (
  <Meta mode={mode} at={at} style={{ position: "absolute", left: 0, right: 0, top: y, textAlign: "center" }}>{children}</Meta>
);
