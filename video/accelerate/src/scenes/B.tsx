import React from "react";
import { Die, Flap, Illustration, K, Line, Panel, Pill, Row, Shot, Source, StampPress, ease } from "../ui/kit";
import { Browser } from "../ui/Footage";
import { mono, sans } from "../theme";
import { ADDR, ST, TX, day, n, short, sync, useCue, utc } from "./common";

type Circ = { id: number; owner: string; team: boolean };
const CIRCUITS = (ST as unknown as { circuits: Circ[] }).circuits;
const NEW_OUTSIDE = CIRCUITS.filter((c) => c.id >= 19 && c.id <= 38 && !c.team);
const NEW_OWNERS = new Set(NEW_OUTSIDE.map((c) => c.owner.toLowerCase())).size;

/** How it works, and what is new: a weighted vote, NAND gates, October, Accelerate, other builders. */
export const How: React.FC = () => {
  const { rel, run, f } = useCue("how");
  const s2 = rel("Cerebr") - 6, s3 = rel("That") - 6, s4 = rel("For") - 6, s5 = rel("and") - 6;
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <Line text="A neuron is a weighted vote." times={run("A", 6)} at={rel("A")} mode="dark" y={150} />
        <Die x={960} y={620} size={360} mode="dark" at={4} pins={[0, 0, 0, 0, 0]} labels={["e0", "e1", "e2", "i0", "i1"]} weights={["+1", "+1", "+1", "−1", "−1"]} threshold="≥ 2" />
        <Source mode="dark" at={rel("vote.")} y={900}>circuit #8 · y = [ e0 + e1 + e2 − i0 − i1 ≥ 2 ]</Source>
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="Cerebr turns it into NAND gates on its own processor." times={run("Cerebr", 10)} at={rel("Cerebr")} mode="light" y={110} size={52} />
        <Browser name="studio" url="cerebr.xyz/app#studio" width={1280} left={320} top={230} enter={s2} hold={s2} startFrom={20} tilt={8} light cams={[{ f: s2, rect: { x: 900, y: 250, w: 560, h: 340 }, z: 1.6 }, { f: s3, rect: { x: 900, y: 250, w: 560, h: 340 }, z: 1.85 }]} />
      </Shot>
      <Shot from={s3} to={s4} mode="dark">
        <Line text="That was October." times={run("That", 3)} at={rel("That")} mode="dark" y={210} size={66} />
        <Flap value="17" at={rel("October.") - 8} mode="dark" x="center" y={430} size={180} />
        <Source mode="dark" at={rel("October.")} y={690}>circuits at the Genesis submission, 8 Oct 2026 · 3 contracts · a 7-tab app</Source>
      </Shot>
      <Shot from={s4} to={s5} mode="light">
        <Line text="For Accelerate, we made it a business." times={run("For", 7)} at={rel("For")} mode="light" y={170} />
        <Panel mode="light" x={510} y={330} w={900} at={rel("For") + 2} title="Built during the event" meta="Nov to Dec 2026">
          {[["Contracts live on X Layer mainnet", "3 → 9"], ["Ways to earn", "0 → 5"], ["App pages", "7 → 21"], ["Tests", "+265"]].map(([l, v], i) => (
            <Row key={l} mode="light" at={rel("Accelerate,") + i * 6} done={rel("made") + i * 7} label={l} value={v} strong={i === 0} />
          ))}
        </Panel>
      </Shot>
      <Shot from={s5} mode="dark">
        <Line text="Twenty new circuits now belong to other wallets." times={run("twenty", 8)} at={rel("twenty")} mode="dark" y={150} />
        {CIRCUITS.map((c, i) => {
          const col = i % 13, row = Math.floor(i / 13);
          const outside = c.id >= 19 && c.id <= 38 && !c.team;
          const lit = outside && f >= rel("belong") + (c.id - 19) * 2;
          const p = ease(f, s5 + i * 0.6, 10);
          return (
            <div key={c.id} style={{ position: "absolute", left: 300 + col * 102, top: 380 + row * 120, width: 86, height: 96, borderRadius: 10, border: `2px solid ${lit ? K.ink : K.panelLine}`, background: lit ? K.ink : "transparent", color: lit ? K.inkDark : K.gray, fontFamily: mono, fontSize: 22, display: "flex", alignItems: "center", justifyContent: "center", opacity: p }}>#{c.id}</div>
          );
        })}
        <Source mode="dark" at={rel("wallets.")} y={780}>#{NEW_OUTSIDE[0]?.id} to #{NEW_OUTSIDE[NEW_OUTSIDE.length - 1]?.id} · {NEW_OUTSIDE.length} circuits · {NEW_OWNERS} wallets outside the team · ownerOf() read at block {n(ST.block)}</Source>
      </Shot>
    </>
  );
};

/** Earn: price per call in USDT, 90% to the creator, royalties up the REF tree. */
export const Earn: React.FC = () => {
  const { rel, run, f } = useCue("earn");
  const s2 = rel("A") - 6, s3 = rel("A", 2) - 6, s4 = rel("Royalties") - 6;
  const creator = 100 - ST.oracle.protocolBps / 100;
  const split = ease(f, rel("keeps"), 18);
  const ask = TX.ask;
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <div style={{ position: "absolute", left: 0, right: 0, top: 260, textAlign: "center", fontFamily: sans, fontSize: 150, letterSpacing: "-0.04em", color: K.ink, opacity: ease(f, rel("Earn.") - 4, 10) }}>Earn.</div>
        <Die x={960} y={720} size={220} mode="dark" at={0} pins={[1, 1, 0]} fire={rel("Earn.") + 8} />
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="A creator prices a circuit per call, in USDT." times={run("A", 9)} at={rel("A")} mode="light" y={110} size={52} />
        <Browser name={ask ? "model39_paid" : "model39"} url="cerebr.xyz/app#models/39" width={1240} left={340} top={200} enter={s2} hold={s2 + 40} startFrom={20} tilt={8} light cams={[{ f: s2, rect: { x: 300, y: 300, w: 1260, h: 400 }, z: 1.15 }, { f: s2 + 50, rect: { x: 320, y: 500, w: 1220, h: 150 }, z: 1.3 }]} />
        <div style={{ position: "absolute", left: 0, right: 0, top: 975, display: "flex", justifyContent: "center", opacity: ease(f, rel("USDT."), 10) }}><Pill mode="light" tone="ok" style={{ fontSize: 26 }}>{ask ? "model #39 · 0.01 USDT per call · 1 paid call · 0.01 USDT revenue" : "model #39 · price set onchain: 0.01 USDT per call"}</Pill></div>
      </Shot>
      <Shot from={s3} to={s4} mode="dark">
        <Line text={`A caller asks. The creator keeps ${creator}%.`} times={[rel("A", 2), rel("caller"), rel("asks,"), rel("the", 1), rel("creator", 1), rel("keeps"), rel("ninety")]} at={rel("A", 2)} mode="dark" y={200} />
        <div style={{ position: "absolute", left: 360, top: 450, width: 1200, height: 120, display: "flex", borderRadius: 16, overflow: "hidden", boxShadow: `0 0 0 2px ${K.panelLine}`, opacity: ease(f, rel("asks,"), 12) }}>
          <div style={{ width: `${100 - (100 - creator) * split}%`, background: split > 0 ? K.lime : K.panel, color: K.inkDark, display: "flex", alignItems: "center", paddingLeft: 34, fontFamily: mono, fontSize: 34 }}>{split > 0.5 ? `creator ${creator}%` : ""}</div>
          <div style={{ flex: 1, background: K.panel, color: K.gray, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: mono, fontSize: 26 }}>{split > 0.5 ? `${100 - creator}%` : ""}</div>
        </div>
        <Source mode="dark" at={rel("percent.")} y={620}>CerebrOracle {short(ADDR.oracle)} · protocolBps() = {ST.oracle.protocolBps}, to the treasury · read onchain{ask ? ` · paid ask ${short(ask.hash, 10, 4)}, ${day(ask.timestampISO)}, ${utc(ask.timestampISO)}: creator 0.009, treasury 0.001 USDT` : ""}</Source>
      </Shot>
      <Shot from={s4} mode="light">
        <Line text="Royalties flow to the neurons it is built on." times={run("Royalties", 9)} at={rel("Royalties")} mode="light" y={150} />
        <Die x={960} y={760} size={200} mode="light" at={s4 + 2} pins={[1, 0, 1]} fire={rel("flow")} />
        <Die x={700} y={430} size={150} mode="light" at={s4 + 6} pins={[1, 1]} fire={rel("neurons") + 4} />
        <Die x={1220} y={430} size={150} mode="light" at={s4 + 10} pins={[0, 1]} fire={rel("built") + 2} />
        <svg width={1920} height={1080} style={{ position: "absolute", left: 0, top: 0 }}>
          <path d="M 900 660 L 760 520 M 1020 660 L 1160 520" fill="none" stroke={K.inkDark} strokeWidth={4} strokeDasharray="14 12" strokeDashoffset={-f * 1.5} opacity={ease(f, rel("flow"), 12)} />
        </svg>
        <Source mode="light" at={rel("on.")} y={900}>RoyaltySplitterFactory {short(ADDR.royaltyFactory)} · an owner can share up to 50% of oracle earnings with the circuits its netlist REFs</Source>
        <Illustration mode="light" />
      </Shot>
    </>
  );
};

const CASES: [string, string][] = [["00", "0"], ["01", "1"], ["10", "1"], ["11", "0"]];

/** Bounties: post a USDT reward with test cases; the contract runs every case; no judge; one-hour challenge. */
export const Bounty: React.FC = () => {
  const { rel, run, f } = useCue("bounty");
  const s2 = rel("Post") - 6, s3 = rel("Solvers") - 6, s4 = rel("No") - 6, s5 = rel("After") - 6;
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <Line text="Need a model?" times={run("Need", 3)} at={rel("Need")} mode="dark" y={230} size={80} />
        <Die x={960} y={640} size={260} mode="dark" at={4} pins={[0, 0, 0]} dim />
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="Post a USDT bounty with test cases." times={run("Post", 7)} at={rel("Post")} mode="light" y={110} />
        <Browser name="bounties" url="cerebr.xyz/app#models/bounties" width={1280} left={320} top={230} enter={s2} {...sync("bounties", "bounties.post", s2 + 14)} tilt={8} light cams={[{ f: s2, z: 1.1 }, { f: s2 + 30, rect: { x: 300, y: 300, w: 1260, h: 300 }, z: 1.35 }, { f: s2 + 70, rect: { x: 300, y: 170, w: 1260, h: 300 }, z: 1.4 }]} />
      </Shot>
      <Shot from={s3} to={s4} mode="dark">
        <Line text="The contract runs every case itself." times={run("the", 6)} at={rel("the")} mode="dark" y={130} />
        <Panel mode="dark" x={510} y={280} w={900} at={s3 + 2} title="One solve, as ModelBounty runs it" meta="illustration">
          <Row mode="dark" at={rel("commit,")} done={rel("commit,") + 8} label="Commit a hash of the netlist" value="keccak256" />
          <Row mode="dark" at={rel("tape")} done={rel("out,") + 4} label="Tape it out" value="circuit #n" />
          {CASES.map(([i, o], k) => (
            <Row key={i} mode="dark" at={rel("runs") + k * 4} done={rel("every") + k * 6} label={`eval() on case ${k + 1}: ${i} → ${o}`} value="pass" strong={k === 3} />
          ))}
        </Panel>
      </Shot>
      <Shot from={s4} to={s5} mode="light">
        <Line text="No judge." times={run("No", 2)} at={rel("No")} mode="light" y={330} size={120} />
        <div style={{ position: "absolute", left: 0, right: 0, top: 560, display: "flex", justifyContent: "center", opacity: ease(f, rel("judge."), 10) }}>
          <Pill mode="light" style={{ fontSize: 24 }}>ModelBounty {short(ADDR.bounty)} · no admin, no upgrade path</Pill>
        </div>
      </Shot>
      <Shot from={s5} mode="dark">
        <Line text="After a one-hour challenge, the winner claims." times={run("After", 7)} at={rel("After")} mode="dark" y={200} />
        <Flap value={n(ST.bounty.challengeWindowSeconds).replace(",", "")} at={rel("one-hour") - 6} mode="dark" x="center" y={420} size={170} />
        <Source mode="dark" at={rel("claims.")} y={660}>CHALLENGE_WINDOW() = {n(ST.bounty.challengeWindowSeconds)} seconds · read onchain · an earlier commit can take over until then</Source>
      </Shot>
    </>
  );
};

/** Guard: a wallet an agent cannot drain; a rule in plain words; every spend passes the circuit; a refusal. */
export const Guard: React.FC = () => {
  const { rel, run, f } = useCue("guard");
  const s2 = rel("Give") - 6, s3 = rel("Write") - 6, s4 = rel("Every") - 6, s5 = rel("If") - 6;
  const ok = TX.spendOk, no = TX.spendBlocked;
  const labels = ["allowlisted", "≤ per-tx cap", "≤ daily cap"];
  return (
    <>
      <Shot from={0} to={s2} mode="light">
        <div style={{ position: "absolute", left: 0, right: 0, top: 260, textAlign: "center", fontFamily: sans, fontSize: 150, letterSpacing: "-0.04em", color: K.inkDark, opacity: ease(f, rel("Guard.") - 4, 10) }}>Guard.</div>
        <Die x={960} y={720} size={220} mode="light" at={0} pins={[1, 1, 1]} />
      </Shot>
      <Shot from={s2} to={s3} mode="dark">
        <Line text="Give an AI agent a wallet it cannot drain." times={run("Give", 9)} at={rel("Give")} mode="dark" y={110} />
        <Browser name="guard" url="cerebr.xyz/app#tools/guard" width={1280} left={320} top={230} enter={s2} hold={s2} startFrom={20} tilt={8} cams={[{ f: s2, rect: { x: 350, y: 180, w: 820, h: 220 }, z: 1.7 }, { f: s3, rect: { x: 450, y: 560, w: 620, h: 280 }, z: 1.7 }]} />
      </Shot>
      <Shot from={s3} to={s4} mode="light">
        <Line text="Write the rule in plain words." times={run("Write", 6)} at={rel("Write")} mode="light" y={110} />
        <Browser name="policy" url="cerebr.xyz/app#tools/policy" width={1280} left={320} top={230} enter={s3} {...sync("policy", "policy.type", rel("Write") + 10)} tilt={8} light cams={[{ f: s3, rect: { x: 330, y: 300, w: 820, h: 80 }, z: 1.8 }, { f: rel("Write") + 110, rect: { x: 330, y: 300, w: 820, h: 80 }, z: 1.8 }, { f: rel("Write") + 160, rect: { x: 900, y: 560, w: 640, h: 220 }, z: 1.8 }]} />
      </Shot>
      <Shot from={s4} to={s5} mode="dark">
        <Line text="Every spend must pass that circuit." times={run("Every", 6)} at={rel("Every")} mode="dark" y={150} />
        <Die x={1010} y={600} size={330} mode="dark" at={s4 + 2} pins={[1, 1, 1]} pinsAt={[0, 1, 2].map((i) => rel("spend") + i * 6)} labels={labels} fire={rel("circuit.")} />
        {f >= rel("circuit.") ? <div style={{ position: "absolute", left: 0, right: 0, top: 850, display: "flex", justifyContent: "center", opacity: ease(f, rel("circuit."), 8) }}><Pill mode="dark" tone="ok" style={{ fontSize: 28 }}>{ok ? "Spent: 1 USDT to the allowlisted treasury" : "approved: the transfer goes through"}</Pill></div> : null}
        <Source mode="dark" at={rel("circuit.") + 6} y={940}>{ok ? `GuardedWallet · policy #39 · tx ${short(ok.hash, 10, 4)} · ${day(ok.timestampISO)}, ${utc(ok.timestampISO)}` : `GuardFactory ${short(ADDR.guardFactory)} · default policy circuit #39`}</Source>
      </Shot>
      <Shot from={s5} mode="light">
        <Line text="If it says no, nothing moves." times={run("If", 6)} at={rel("If")} mode="light" y={150} size={64} />
        {no ? (
          <Browser name="verify_spendBlocked" url={`cerebr.xyz/app#tools/verify?tx=${short(no.hash, 6, 4)}`} width={1180} left={370} top={230} enter={s5} {...sync("verify_spendBlocked", "verify_spendBlocked.result", s5 - 10)} tilt={8} cams={[{ f: s5, rect: { x: 300, y: 545, w: 1260, h: 290 }, z: 1.5 }, { f: rel("moves.") + 20, rect: { x: 300, y: 515, w: 1260, h: 290 }, z: 1.6 }]} />
        ) : (
          <Die x={900} y={620} size={330} mode="light" at={s5 + 2} pins={[0, 1, 1]} labels={labels} refuse={rel("no,")} />
        )}
        <StampPress at={rel("nothing")} text="BLOCKED" color={K.redInk} x={no ? 1480 : 1380} y={no ? 860 : 620} size={58} />
        <Source mode="light" at={rel("moves.")} y={no ? 1000 : 900}>{no ? `1 USDT to 0x…dEaD, not allowlisted · Blocked, funds stay · tx ${short(no.hash, 10, 4)} · ${day(no.timestampISO)}, ${utc(no.timestampISO)}` : "recipient not on the allowlist: the wallet logs Blocked and keeps the funds"}</Source>
      </Shot>
    </>
  );
};
