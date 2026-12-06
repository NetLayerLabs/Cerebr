import React from "react";
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile } from "remotion";
import { T, scene, wordAt } from "./timing";
import { K } from "./ui/kit";
import { clamp } from "./ui/motion";
import { markOf } from "./ui/Footage";
import { Open, Problem, TapeOut, Turn } from "./scenes/A";
import { Bounty, Earn, Guard, How } from "./scenes/B";
import { Close, Live, Next, Prove, Unique } from "./scenes/C";

const SCENES: Record<string, React.FC> = {
  open: Open, problem: Problem, tapeout: TapeOut, turn: Turn, how: How, earn: Earn, bounty: Bounty,
  guard: Guard, prove: Prove, live: Live, unique: Unique, next: Next, close: Close,
};

// Music sits under the voice: ducked while a line is spoken, faded in and out.
const LINES = T.scenes.flatMap((s) => s.lines.map((l) => [l.startFrame, l.words[l.words.length - 1].end] as const));
const DUCK: number[] = (() => {
  const v = new Array<number>(T.totalFrames + 1).fill(0);
  for (let f = 0; f <= T.totalFrames; f++) {
    let d = 0;
    for (const [a, b] of LINES) d = Math.max(d, interpolate(f, [a - 10, a, b, b + 14], [0, 1, 1, 0], clamp));
    v[f] = d;
  }
  return v;
})();
const musicVolume = (f: number) => {
  const end = T.totalFrames;
  const fadeIn = interpolate(f, [0, 20], [0, 1], clamp);
  // The bed hands over to the finale hit on the cut to the closing lockup.
  const close = scene("close").from;
  const fadeOut = interpolate(f, [close + 2, close + 16], [1, 0], clamp);
  return (0.55 - 0.4 * DUCK[Math.min(end, Math.max(0, f))]) * fadeIn * fadeOut;
};

interface Fx { file: string; at: number; vol: number }
/** Every effect has a visible cause on screen: a flap, a pin lighting, a neuron firing, a stamp, a click. */
function effects(): Fx[] {
  const sc = (id: string) => scene(id).from;
  const w = (id: string, word: string, n = 0) => wordAt(id, word, n);
  const flips = (at: number, k = 3) => Array.from({ length: k }, (_, i) => ({ file: "tick", at: at + i * 6, vol: 0.3 - i * 0.02 }));
  const paste = w("prove", "Paste") + 4;
  const vMark = (m: string) => paste + markOf("verify_go", `verify_go.${m}`) - markOf("verify_go", "verify_go.paste");
  const typeAt = w("guard", "Write") + 10;
  const fx: Fx[] = [
    // open
    ...flips(w("open", "Your") + 2, 4),
    ...[0, 1, 2].map((i) => ({ file: "relay", at: w("open", "did") + i * 4, vol: 0.3 })),
    { file: "fire", at: w("open", "yes?"), vol: 0.5 },
    { file: "denied", at: w("open", "no?"), vol: 0.16 },
    // problem
    ...flips(w("problem", "forty-seven") - 6, 4),
    ...flips(w("problem", "fifty-five") - 6, 4),
    { file: "denied", at: w("problem", "no.") + 4, vol: 0.2 },
    // tapeout
    ...flips(w("tapeout", "every") - 4, 2),
    ...flips(w("tapeout", "millionths") - 6, 4),
    ...Array.from({ length: 6 }, (_, i) => ({ file: "tick", at: w("tapeout", "burns") + i * 5, vol: 0.26 })),
    { file: "click", at: w("tapeout", "eval,"), vol: 0.32 },
    { file: "fire", at: w("tapeout", "free,"), vol: 0.4 },
    { file: "seal", at: w("tapeout", "call"), vol: 0.35 },
    // turn
    { file: "riser", at: sc("turn") + 4, vol: 0.22 },
    { file: "seal", at: w("turn", "Neurons", 1) - 4, vol: 0.5 },
    { file: "impact", at: w("turn", "Neurons", 1) - 4, vol: 0.3 },
    // how
    ...flips(w("how", "October.") - 8, 2),
    ...[0, 1, 2, 3].map((i) => ({ file: "click", at: w("how", "made") + i * 7, vol: 0.26 })),
    { file: "pop", at: w("how", "belong"), vol: 0.25 },
    // earn
    { file: "fire", at: w("earn", "Earn.") + 8, vol: 0.45 },
    { file: "whoosh", at: w("earn", "A") - 6, vol: 0.16 },
    { file: "coin", at: w("earn", "keeps"), vol: 0.45 },
    { file: "fire", at: w("earn", "flow"), vol: 0.35 },
    // bounty
    { file: "whoosh", at: w("bounty", "Post") - 6, vol: 0.16 },
    { file: "click", at: w("bounty", "commit,") + 8, vol: 0.3 },
    { file: "click", at: w("bounty", "out,") + 4, vol: 0.3 },
    ...[0, 1, 2, 3].map((i) => ({ file: "tick", at: w("bounty", "every") + i * 6, vol: 0.3 })),
    ...flips(w("bounty", "one-hour") - 6, 4),
    // guard
    { file: "whoosh", at: w("guard", "Give") - 6, vol: 0.16 },
    { file: "typing", at: typeAt, vol: 0.2 },
    { file: "typing", at: typeAt + 60, vol: 0.18 },
    ...[0, 1, 2].map((i) => ({ file: "relay", at: w("guard", "spend") + i * 6, vol: 0.33 })),
    { file: "fire", at: w("guard", "circuit."), vol: 0.5 },
    { file: "denied", at: w("guard", "no,"), vol: 0.3 },
    { file: "stamp", at: w("guard", "nothing"), vol: 0.55 },
    // prove
    { file: "click", at: paste - 2, vol: 0.3 },
    { file: "click", at: vMark("click") + 30, vol: 0.32 },
    { file: "chime", at: vMark("result"), vol: 0.26 },
    { file: "stamp", at: w("prove", "verified") + 4, vol: 0.55 },
    // live
    ...[0, 1, 2].map((i) => ({ file: "pop", at: w("live", ["creators", "teams", "agents"][i]), vol: 0.24 })),
    ...[0, 1, 2, 3, 4, 5].map((i) => ({ file: "click", at: w("live", "six") + i * 6, vol: 0.24 })),
    ...flips(w("live", "fourteen") - 4, 2),
    ...flips(w("live", "two") - 4, 3),
    // unique
    { file: "fire", at: w("unique", "circuit"), vol: 0.35 },
    { file: "fire", at: w("unique", "re-run."), vol: 0.4 },
    { file: "stamp", at: w("unique", "judges,") + 4, vol: 0.5 },
    { file: "denied", at: w("unique", "no,"), vol: 0.28 },
    // next
    { file: "ping", at: w("next", "asks") + 30, vol: 0.35 },
    { file: "fire", at: w("next", "TapeSend.") + 6, vol: 0.35 },
    // close
    { file: "seal", at: sc("close") + 4, vol: 0.3 },
    { file: "pop", at: w("close", "Try"), vol: 0.25 },
    { file: "finale", at: sc("close") + 2, vol: 0.5 },
  ];
  return fx.filter((x) => Number.isFinite(x.at) && x.at >= 0 && x.at < T.totalFrames);
}

export const Film: React.FC = () => (
  <AbsoluteFill style={{ background: K.black }}>
    {T.scenes.map((s) => {
      const S = SCENES[s.id];
      return S ? (
        <Sequence key={s.id} from={s.from} durationInFrames={s.durationInFrames} name={s.id}>
          <S />
        </Sequence>
      ) : null;
    })}
    <Audio src={staticFile("audio/music.mp3")} volume={musicVolume} />
    {T.scenes.flatMap((s) => s.lines).map((l, i) => (
      <Sequence key={`vo${i}`} from={l.startFrame} durationInFrames={l.durationFrames} name={`vo ${l.text.slice(0, 18)}`}>
        <Audio src={staticFile(l.file)} volume={1} />
      </Sequence>
    ))}
    {effects().map((x, i) => (
      <Sequence key={`fx${i}`} from={x.at} durationInFrames={x.file === "finale" ? 400 : 150} name={`fx ${x.file}`}>
        <Audio src={staticFile(`audio/sfx/${x.file}.mp3`)} volume={x.vol} />
      </Sequence>
    ))}
  </AbsoluteFill>
);
