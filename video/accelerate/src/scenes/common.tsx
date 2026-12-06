import React from "react";
import { useCurrentFrame } from "remotion";
import { scene, wordAt } from "../timing";
import { ease } from "../ui/kit";
import onchain from "../../data/onchain.json";
import { markOf } from "../ui/Footage";

/** Scene-local frame and word cues: rel("word", n) is when the nth "word" is spoken, scene-local. */
export function useCue(id: string) {
  const s = scene(id);
  const f = useCurrentFrame();
  const rel = (w: string, n = 0) => wordAt(id, w, n) - s.from;
  /** Local start frames of `count` consecutive spoken words from the nth `w` (for a shot sentence that is the spoken words). */
  const run = (w: string, count: number, n = 0) => {
    const words = s.lines.flatMap((l) => l.words);
    const clean = (x: string) => x.toLowerCase().replace(/[^a-z0-9']/g, "");
    const idx = words.map((x, i) => [clean(x.word), i] as const).filter(([x]) => x === clean(w)).map(([, i]) => i)[n];
    if (idx == null) throw new Error(`run: "${w}" #${n} not in ${id}`);
    return words.slice(idx, idx + count).map((x) => x.start - s.from);
  };
  return { s, f, rel, run, dur: s.durationInFrames };
}

/** A screen that settles: pulls back from a slight 3D tilt, then floats. */
export const Settle: React.FC<{ at?: number; children: React.ReactNode; rot?: number }> = ({ at = 0, children, rot = 9 }) => {
  const f = useCurrentFrame();
  const p = ease(f, at, 34);
  const float = Math.sin((f - at) / 45) * 0.6;
  return (
    <div style={{ position: "absolute", inset: 0, perspective: 2600 }}>
      <div style={{ position: "absolute", inset: 0, transform: `rotateY(${(1 - p) * -rot + float * 0.6}deg) rotateX(${(1 - p) * 5 + float * 0.3}deg) scale(${0.92 + 0.08 * p})`, transformOrigin: "50% 50%", opacity: Math.min(1, p * 2) }}>{children}</div>
    </div>
  );
};

export type Ev = { event: string; [k: string]: unknown };
export type Tx = { what: string; hash: string; blockNumber: number; timestampISO: string; from: string; to: string | null; contractAddress: string | null; status: string; events: Ev[]; explorer: string };
type State = {
  block: number; circuitsNextId: number; transistorsMinted: number;
  agent: { decisions: number; go: number; noGo: number; abstain: number };
  outsideCircuits: { count: number; ids: number[]; distinctOwners: number };
  oracle: { protocolBps: number; priceDelaySeconds: number }; bounty: { bountyCount: number; challengeWindowSeconds: number };
};
const O = onchain as unknown as { readAt: string; addresses: Record<string, string>; txs: Record<string, Tx>; state: State };
export const TX = O.txs;
export const ST = O.state;
export const ADDR = O.addresses;
export const READ_AT = O.readAt;

export const n = (v: number | string) => Number(v).toLocaleString("en-US");
export const blk = (h: number) => `block ${n(h)}`;
export const utc = (iso: string) => `${iso.slice(11, 16)} UTC`;
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const short = (h: string, a = 6, b = 4) => `${h.slice(0, a)}…${h.slice(-b)}`;

/** Browser timing so clip mark `m` of `name` lands on scene-local frame `at` (startFrom / hold). */
export const sync = (name: string, m: string, at: number) => {
  const d = markOf(name, m) - at;
  return { startFrom: Math.max(0, d), hold: Math.max(0, -d) };
};
