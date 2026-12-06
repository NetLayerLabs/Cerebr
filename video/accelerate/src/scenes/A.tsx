import React from "react";
import { Img, staticFile } from "remotion";
import { Bits, Die, Flap, K, Line, Lockup, ON, Panel, Pill, Row, Shot, Source, Illustration, ease, type Mode } from "../ui/kit";
import { Browser } from "../ui/Footage";
import { mono } from "../theme";
import { ST, TX, blk, day, n, short, useCue, utc, ADDR } from "./common";

const GO_PINS = [1, 1, 0, 0, 0] as const;

/** TapeOut's bow-tie mark, as tapeout.net draws it (app/src/components/PartnerMarks.tsx). */
export const TapeOutMark: React.FC<{ h: number; color: string; style?: React.CSSProperties }> = ({ h, color, style }) => (
  <svg width={h * (1020 / 856)} height={h} viewBox="0 0 1020 856" style={style}>
    <path fill={color} fillRule="evenodd" d="M0 0L472 256L472 599L0 856ZM41 72L41 786L431 575L431 283ZM1020 0L548 256L548 599L1020 856ZM979 72L979 786L589 575L589 283Z" />
  </svg>
);

/** A NAND gate glyph (D body and an output bubble), drawn in over `p`. */
const Nand: React.FC<{ x: number; y: number; w: number; p: number; color: string }> = ({ x, y, w, p, color }) => (
  <svg width={w} height={w * 0.7} viewBox="0 0 100 70" style={{ position: "absolute", left: x, top: y, overflow: "visible", opacity: Math.min(1, p * 1.5) }}>
    <path d="M10 5 H45 A30 30 0 0 1 45 65 H10 Z" fill="none" stroke={color} strokeWidth={4} strokeDasharray={`${260 * p} 400`} />
    <circle cx={81} cy={35} r={6} fill="none" stroke={color} strokeWidth={4} opacity={p > 0.9 ? 1 : 0} />
    <line x1={-6} y1={20} x2={10} y2={20} stroke={color} strokeWidth={4} opacity={p > 0.5 ? 1 : 0} />
    <line x1={-6} y1={50} x2={10} y2={50} stroke={color} strokeWidth={4} opacity={p > 0.5 ? 1 : 0} />
    <line x1={87} y1={35} x2={104} y2={35} stroke={color} strokeWidth={4} opacity={p > 0.9 ? 1 : 0} />
  </svg>
);

/** Cold open: the live agent's real Go, decision #7572 on 6 Dec 2026, 15:56:35 UTC. */
export const Open: React.FC = () => {
  const { rel, run, f } = useCue("open");
  const s2 = rel("Why") - 6, s3 = rel("And") - 6;
  const ok = TX.spendOk;
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <Line text="Your AI agent just spent money." times={run("Your", 6)} at={rel("Your")} mode="dark" y={200} size={64} />
        <Flap value="1 USDT" at={rel("Your") + 2} mode="dark" x="center" y={420} size={180} stagger={1} spinFrames={12} />
        <Source mode="dark" at={rel("money.")} y={700}>a real agent spend on X Layer · GuardedWallet {short("0xC64Fb666f3B1bED6Cd39A21FA6E4163b98d83c36")} · tx {short(ok.hash, 10, 4)} · {day(ok.timestampISO)}, {utc(ok.timestampISO)}</Source>
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="Why did it say yes?" times={run("Why", 5)} at={rel("Why")} mode="light" y={210} size={72} />
        <Die x={960} y={640} size={300} mode="light" at={s2 + 2} pins={[1, 1, 0]} pinsAt={[0, 1, 2].map((i) => rel("did") + i * 4)} fire={rel("yes?")} />
      </Shot>
      <Shot from={s3} mode="dark">
        <Line text="And who could have said no?" times={run("And", 6)} at={rel("And")} mode="dark" y={210} size={72} />
        <Die x={960} y={640} size={300} mode="dark" at={s3 + 2} pins={[0, 0, 0]} dim />
        <div style={{ position: "absolute", left: 1180, top: 560, fontFamily: mono, fontSize: 120, color: K.grayDark, opacity: ease(f, rel("no?"), 10) }}>?</div>
      </Shot>
    </>
  );
};

/** The problem, with two real cases: Freysa (29 Nov 2024) and AIXBT (18 Mar 2025). */
export const Problem: React.FC = () => {
  const { rel, run } = useCue("problem");
  const s2 = rel("Freysa") - 6, s3 = rel("A") - 6, s4 = rel("Nothing") - 6;
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <Line text="AI agents now hold keys and money." times={run("AI", 7)} at={rel("AI")} mode="dark" y={200} />
        <Panel mode="dark" x={560} y={400} w={800} at={rel("hold")} title="An agent's wallet" meta="illustration">
          <Row mode="dark" at={rel("keys")} state="none" label="Signs with" value="the agent's own key" />
          <Row mode="dark" at={rel("money.")} state="none" label="Who can say no" value="nobody" />
        </Panel>
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="Freysa was talked into paying out $47,000." times={run("Freysa", 7)} at={rel("Freysa")} mode="light" y={210} />
        <Flap value="$47,000" at={rel("forty-seven") - 6} mode="light" x="center" y={420} size={180} tone="bad" />
        <Source mode="light" at={rel("dollars.")} y={680}>Freysa, an AI agent guarding a prize pool · 29 Nov 2024 · 13.19 ETH · reported by The Block</Source>
      </Shot>
      <Shot from={s3} to={s4} mode="dark">
        <Line text="A hacked dashboard made AIXBT send 55.5 ETH." times={run("A", 8)} at={rel("A")} mode="dark" y={210} />
        <Flap value="55.5 ETH" at={rel("fifty-five") - 6} mode="dark" x="center" y={420} size={180} tone="bad" />
        <Source mode="dark" at={rel("ETH.")} y={680}>AIXBT, an AI agent on X · 18 Mar 2025 · about $100,000 · reported by The Block</Source>
      </Shot>
      <Shot from={s4} mode="light">
        <Line text="Nothing onchain could say no." times={run("Nothing", 5)} at={rel("Nothing")} mode="light" y={220} size={66} />
        <Die x={960} y={650} size={280} mode="light" at={s4 + 4} pins={[0, 0, 0]} dim />
      </Shot>
    </>
  );
};

/** TapeOut, given weight: gates on X Layer, a transistor per gate, eval for free, REF. */
export const TapeOut: React.FC = () => {
  const { rel, run, f } = useCue("tapeout");
  const s1 = rel("a") - 6, s2 = rel("Each") - 6, s3 = rel("Anyone") - 6, s4 = rel("and", 2) - 6;
  const logo = ease(f, 0, 24);
  const gates = 6;
  const p39 = TX.policy39;
  const t2 = [...run("Each", 5), ...run("the", 4)];
  return (
    <>
      <Shot from={0} to={s1} mode="dark">
        <div style={{ position: "absolute", left: 0, right: 0, top: 230, display: "flex", justifyContent: "center", alignItems: "center", gap: 70, opacity: logo, transform: `scale(${0.94 + 0.06 * logo})` }}>
          <TapeOutMark h={150} color={K.ink} />
          <div style={{ width: 2, height: 120, background: K.panelLine }} />
          <Img src={staticFile("brand/xlayer-logo-white.svg")} style={{ height: 74, width: "auto", opacity: ease(f, rel("X"), 14) }} />
        </div>
        <Line text="TapeOut puts logic gates on X Layer." times={run("TapeOut", 7)} at={rel("TapeOut")} mode="dark" y={560} />
        <Source mode="dark" at={rel("Layer:")} y={700}>TapeOut processors are created through its factory on X Layer · Cerebr is processor 275</Source>
      </Shot>
      <Shot from={s1} to={s2} mode="light">
        <Line text="A block every second. Fees of a few millionths of an OKB." times={[rel("a"), rel("block"), rel("every"), rel("second,"), rel("fees"), rel("of"), rel("a", 1), rel("few"), rel("millionths"), rel("of", 1), rel("an"), rel("OKB.")]} at={rel("a")} mode="light" y={190} />
        <Flap value="1s" at={rel("every") - 4} mode="light" x={560} y={400} size={170} />
        <div style={{ position: "absolute", left: 360, width: 600, top: 640, textAlign: "center", fontFamily: mono, fontSize: 26, color: K.grayDark, opacity: ease(f, rel("second,"), 10) }}>per block</div>
        <Flap value="0.0000052" at={rel("millionths") - 6} mode="light" x={1010} y={400} size={110} stagger={1} />
        <div style={{ position: "absolute", left: 960, width: 760, top: 640, textAlign: "center", fontFamily: mono, fontSize: 26, color: K.grayDark, opacity: ease(f, rel("OKB."), 10) }}>OKB fee</div>
        <Source mode="light" at={rel("OKB.") + 4} y={760}>86,400 blocks in the 24 h to block 77,815,489 · fee of the guarded 1 USDT spend: 260,493 gas × 0.02 gwei · tx {short(TX.spendOk.hash, 10, 4)}</Source>
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="Each gate burns a transistor. The circuit lives onchain." times={t2} at={t2[0]} mode="light" y={190} />
        {Array.from({ length: gates }, (_, i) => {
          const p = ease(f, rel("gate") + i * 4, 16);
          const burn = ease(f, rel("burns") + i * 5, 10);
          return (
            <React.Fragment key={i}>
              <Nand x={330 + i * 215} y={430} w={150} p={p} color={K.inkDark} />
              <div style={{ position: "absolute", left: 330 + i * 215 + 40, top: 580, width: 70, height: 70, borderRadius: 10, border: `2px solid ${burn > 0.5 ? K.grayDark : K.inkDark}`, background: burn > 0.5 ? "transparent" : K.inkDark, opacity: p, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: mono, fontSize: 18, color: burn > 0.5 ? K.grayDark : K.white }}>{burn > 0.5 ? "burned" : "NAND"}</div>
            </React.Fragment>
          );
        })}
        <div style={{ position: "absolute", left: 300, top: 400, width: 1320, height: 290, borderRadius: 18, border: `2px solid ${K.inkDark}`, opacity: ease(f, rel("circuit"), 12) }} />
        <Source mode="light" at={rel("onchain.")} y={740}>Cerebr processor {short(ADDR.processor)} · {n(ST.transistorsMinted)} transistors minted, the full supply</Source>
        <Illustration mode="light" />
      </Shot>
      <Shot from={s3} to={s4} mode="dark">
        <Line text="Anyone can run it with eval, for free." times={run("Anyone", 8)} at={rel("Anyone")} mode="dark" y={190} />
        <div style={{ position: "absolute", left: 0, right: 0, top: 380, textAlign: "center", fontFamily: mono, fontSize: 54, color: K.ink, opacity: ease(f, rel("eval,") - 4, 12) }}>eval(8, inputs)</div>
        <Bits bits={[...GO_PINS]} at={rel("eval,")} mode="dark" x={620} y={520} size={74} label="in" />
        <Bits bits={[1]} at={rel("free,")} mode="dark" x={1180} y={520} size={74} label="out" tone="ok" />
        <Source mode="dark" at={rel("free,")} y={680}>circuit #8, the agent's 19-gate neuron · a view call: no wallet, no gas</Source>
      </Shot>
      <Shot from={s4} mode="light">
        <Line text="REF lets circuits call each other." times={run("REF", 6)} at={rel("REF")} mode="light" y={190} />
        <Die x={560} y={500} size={170} mode="light" at={s4 + 2} pins={[1, 1]} />
        <Die x={560} y={760} size={170} mode="light" at={s4 + 6} pins={[1, 0]} />
        <svg width={1920} height={1080} style={{ position: "absolute", left: 0, top: 0 }}>
          <path d="M 656 500 H 760 V 600 H 840 M 656 760 H 760 V 680 H 840" fill="none" stroke={K.inkDark} strokeWidth={4} strokeDasharray={`${700 * ease(f, rel("lets"), 18)} 900`} />
        </svg>
        <Die x={1060} y={640} size={260} mode="light" at={rel("circuits") - 4} pins={[1, 1, 0]} />
        <div style={{ position: "absolute", left: 330, top: 380, fontFamily: mono, fontSize: 22, color: K.grayDark }}>#1 AND</div>
        <div style={{ position: "absolute", left: 330, top: 870, fontFamily: mono, fontSize: 22, color: K.grayDark }}>#1 AND</div>
        <div style={{ position: "absolute", left: 1220, top: 610, fontFamily: mono, fontSize: 26, color: K.inkDark, opacity: ease(f, rel("call"), 12) }}>#39 · 0 transistors</div>
        <Source mode="light" at={rel("other.")} y={960}>guard policy #39 is two REFs to circuit #1 · taped out {day(p39.timestampISO)}, {utc(p39.timestampISO)} · tx {short(p39.hash, 10, 4)}</Source>
      </Shot>
    </>
  );
};

/** The turn: the die becomes the chip mark; the lockup and the tagline. */
export const Turn: React.FC = () => {
  const { rel, run, f } = useCue("turn");
  const s2 = rel("Neurons", 1) - 6;
  return (
    <>
      <Shot from={0} to={s2} mode="light">
        <Line text="Cerebr compiles neurons into those gates." times={run("Cerebr", 6)} at={rel("Cerebr")} mode="light" y={200} size={64} />
        <Die x={960} y={640} size={330} mode="light" at={-20} pins={[1, 0, 1]} morph={ease(f, rel("compiles"), 44)} />
      </Shot>
      <Shot from={s2} mode="dark">
        <Lockup x="center" y={360} h={130} mode="dark" at={s2 + 2} />
        <Line text="Neurons that earn, guard and prove." times={run("Neurons", 6, 1)} at={rel("Neurons", 1)} mode="dark" y={620} size={62} />
      </Shot>
    </>
  );
};
