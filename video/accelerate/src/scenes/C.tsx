import React from "react";
import { Img, staticFile } from "remotion";
import { Die, Flap, Illustration, K, Line, Lockup, Panel, Pill, Row, Shot, Source, StampPress, ease } from "../ui/kit";
import { Browser, clip } from "../ui/Footage";
import { mono, sans } from "../theme";
import { ADDR, TX, blk, day, n, short, sync, useCue, utc } from "./common";
import { TapeOutMark } from "./A";

/** Prove: paste the opening's transaction into Proof of Decision; eval() re-run at that block. */
export const Prove: React.FC = () => {
  const { rel, run, f } = useCue("prove");
  const s2 = rel("Paste") - 6, s3 = rel("Our") - 6;
  const go = TX.agentGo;
  const t2 = [...run("Paste", 3), ...run("Cerebr", 7)];
  const ev = go.events.find((e) => e.event === "Decision") as { seq: number; inputs: string } | undefined;
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <div style={{ position: "absolute", left: 0, right: 0, top: 260, textAlign: "center", fontFamily: sans, fontSize: 150, letterSpacing: "-0.04em", color: K.ink, opacity: ease(f, rel("Prove.") - 4, 10) }}>Prove.</div>
        <Die x={960} y={720} size={220} mode="dark" at={0} pins={[1, 1, 0, 0, 0]} />
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="Paste any transaction. Cerebr re-runs the circuit at that block." times={t2} at={t2[0]} mode="light" y={100} size={50} />
        <Browser name="verify_go" url="cerebr.xyz/app#tools/verify" width={1280} left={320} top={220} enter={s2} {...sync("verify_go", "verify_go.paste", rel("Paste") + 4)} tilt={8} light cams={[{ f: s2, rect: { x: 300, y: 190, w: 1260, h: 170 }, z: 1.5 }, { f: rel("Paste") + 95, rect: { x: 300, y: 190, w: 1260, h: 170 }, z: 1.5 }, { f: rel("Paste") + 150, rect: { x: 300, y: 160, w: 1260, h: 380 }, z: 1.45 }]} />
      </Shot>
      <Shot from={s3} mode="dark">
        <Line text="Our live agent's Go: verified onchain." times={run("Our", 6)} at={rel("Our")} mode="dark" y={130} />
        <Panel mode="dark" x={510} y={290} w={900} at={s3 + 2} title={`Decision #${ev?.seq ?? ""} · CerebrAgent`} meta={blk(go.blockNumber)}>
          <Row mode="dark" at={rel("live")} done={rel("live") + 6} label="Circuit" value="#8 Go/No-Go Neuron" />
          <Row mode="dark" at={rel("agent's")} done={rel("agent's") + 6} label="Inputs, pin 0 first" value="1 1 0 0 0" />
          <Row mode="dark" at={rel("Go:")} done={rel("Go:") + 6} label="Recorded verdict" value="Go" />
          <Row mode="dark" at={rel("verified") - 4} done={rel("verified")} label="eval() re-run at that block" value="Go" strong />
        </Panel>
        <StampPress at={rel("verified") + 4} text="VERIFIED ONCHAIN" color={K.lime} x={960} y={820} size={50} rot={-4} />
        <Source mode="dark" at={rel("onchain.") + 8} y={960}>tx {short(go.hash, 10, 4)} · {day(go.timestampISO)}, {go.timestampISO.slice(11, 19)} UTC · replayed on cerebr.xyz, no wallet</Source>
      </Shot>
    </>
  );
};

const DEPLOYED: [string, string][] = [["CerebrOracle", ADDR.oracle], ["ModelBounty", ADDR.bounty], ["CerebrSubscriptions", ADDR.subscriptions], ["AgentLauncher", ADDR.launcher], ["GuardFactory", ADDR.guardFactory], ["RoyaltySplitterFactory", ADDR.royaltyFactory]];

/** Who it is for, and what was built during the event. */
export const Live: React.FC = () => {
  const { rel, run } = useCue("live");
  const s2 = rel("Built") - 6, s3 = rel("fourteen") - 6, s4 = rel("two") - 6;
  const who: [string, string, string][] = [["Creators", "sell inference per call", "creators"], ["Teams", "post a bounty for a model", "teams"], ["Agents", "get a wallet with limits", "agents"]];
  return (
    <>
      <Shot from={0} to={s2} mode="light">
        <Line text="For creators, teams and agents." times={[rel("for"), rel("creators"), rel("teams"), rel("and"), rel("agents")]} at={rel("for")} mode="light" y={210} />
        {who.map(([t, s, w], i) => (
          <Panel key={t} mode="light" x={300 + i * 450} y={420} w={420} at={rel(w)} title={t}>
            <div style={{ fontSize: 24, color: K.grayDark, paddingTop: 10, lineHeight: 1.3 }}>{s}</div>
          </Panel>
        ))}
      </Shot>
      <Shot from={s2} to={s3} mode="dark">
        <Line text="Six contracts, live on X Layer mainnet." times={run("six", 7)} at={rel("six")} mode="dark" y={110} />
        <Panel mode="dark" x={460} y={240} w={1000} at={s2 + 2} title="Built during the event" meta="X Layer · chain 196">
          {DEPLOYED.map(([name, a], i) => (
            <Row key={name} mode="dark" at={s2 + 8 + i * 5} done={rel("six") + i * 6} label={name} value={short(a, 6, 4)} strong={i === 0} />
          ))}
        </Panel>
        <Source mode="dark" at={rel("mainnet,")} y={760}>deployed {day(TX.oracleDeploy.timestampISO)}, {utc(TX.oracleDeploy.timestampISO)} to {utc(TX.royaltyDeploy.timestampISO)} · Sourcify exact match · no admin, no upgrade path</Source>
      </Shot>
      <Shot from={s3} to={s4} mode="light">
        <Line text="Fourteen new pages." times={run("fourteen", 3)} at={rel("fourteen")} mode="light" y={210} />
        <Flap value="14" at={rel("fourteen") - 4} mode="light" x="center" y={420} size={180} />
        <Source mode="light" at={rel("pages,")} y={680}>21 pages in the app, from 7 tabs before the event</Source>
      </Shot>
      <Shot from={s4} mode="dark">
        <Line text="265 new tests." times={[rel("two"), rel("new", 1), rel("tests.")]} at={rel("two")} mode="dark" y={210} />
        <Flap value="265" at={rel("two") - 4} mode="dark" x="center" y={420} size={180} />
        <Source mode="dark" at={rel("tests.")} y={680}>162 Foundry · 163 SDK · 73 services, all passing · from 43, 90 and 0 in October</Source>
      </Shot>
    </>
  );
};

/** What makes it different. */
export const Unique: React.FC = () => {
  const { rel, run, f } = useCue("unique");
  const s2 = rel("Every") - 6, s3 = rel("A", 1) - 6, s4 = rel("And") - 6;
  return (
    <>
      <Shot from={0} to={s2} mode="light">
        <Line text="What makes Cerebr different?" times={run("What", 4)} at={rel("What")} mode="light" y={230} size={72} />
        <Die x={960} y={660} size={260} mode="light" at={4} pins={[0, 0, 0]} />
      </Shot>
      <Shot from={s2} to={s3} mode="dark">
        <Line text="Every answer is a circuit anyone can re-run." times={run("Every", 8)} at={rel("Every")} mode="dark" y={170} />
        <Die x={720} y={620} size={260} mode="dark" at={s2 + 2} pins={[1, 1, 0]} fire={rel("circuit") } />
        <Die x={1200} y={620} size={260} mode="dark" at={rel("anyone")} pins={[1, 1, 0]} fire={rel("re-run.")} />
        <div style={{ position: "absolute", left: 870, top: 590, width: 180, textAlign: "center", fontFamily: mono, fontSize: 40, color: K.gray, opacity: ease(f, rel("re-run."), 10) }}>=</div>
      </Shot>
      <Shot from={s3} to={s4} mode="light">
        <Line text="A contract judges, not a person." times={run("A", 6, 1)} at={rel("A", 1)} mode="light" y={210} />
        <StampPress at={rel("judges,") + 4} text="PASS · eval()" color={K.inkDark} x={960} y={600} size={64} rot={-5} />
      </Shot>
      <Shot from={s4} mode="dark">
        <Line text="When the policy says no, the money stays." times={run("when", 8)} at={rel("when")} mode="dark" y={170} />
        <Die x={960} y={600} size={300} mode="dark" at={s4 + 2} pins={[0, 1, 1]} refuse={rel("no,")} />
        {f >= rel("stays.") - 4 ? <div style={{ position: "absolute", left: 0, right: 0, top: 860, display: "flex", justifyContent: "center", opacity: ease(f, rel("stays.") - 4, 8) }}><Pill mode="dark" tone="bad" style={{ fontSize: 26 }}>Blocked · the funds stay in the wallet</Pill></div> : null}
      </Shot>
    </>
  );
};

/** What's next: DeWEB and TapeKit, then TapeSend. */
export const Next: React.FC = () => {
  const { rel, run, f } = useCue("next");
  const s2 = rel("The") - 6, s3 = rel("Next,") - 6;
  const site = TX.deweb, opened = TX.dewebOpen;
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <Line text="Cerebr now lives on X Layer itself, on DeWEB." times={run("Cerebr", 9)} at={rel("Cerebr")} mode="dark" y={110} />
        <Browser name="deweb" url="39-2-275.tapekit.org" width={1200} left={360} top={220} enter={2} hold={30} startFrom={45} tilt={8} cams={[{ f: 0, z: 1.05 }, { f: s2, z: 1.15 }]} />
        <Source mode="dark" at={rel("DeWEB.")} y={960}>{site ? `39.2.275.tape · bound for 12 months · tx ${short(site.hash, 10, 4)} · ${day(site.timestampISO)}, ${utc(site.timestampISO)}` : "39.2.275.tape"}</Source>
      </Shot>
      <Shot from={s2} to={s3} mode="light">
        <Line text="The whole app is served from chain, through TapeKit." times={run("The", 10)} at={rel("The")} mode="light" y={110} />
        <Browser name="deweb_app" url="39-2-275.tapekit.org/app#processor" width={1200} left={360} top={220} enter={s2} hold={s2 + 10} startFrom={15} tilt={8} cams={[{ f: s2, z: 1.0 }, { f: s3, z: 1.06 }]} />
        <Source mode="light" at={rel("chain,")} y={985}>{`circuit #39's site container ${short("0x23cc77621E2F855DC8612e09FC6aAc2C12edC79A")} · 23 files, 1.95 MB · 102 transactions on X Layer mainnet${opened ? `, from block ${n(opened.blockNumber)}` : ""}`}</Source>
      </Shot>
      <Shot from={s3} mode="dark">
        <Line text="Next, paid asks between agents, over TapeSend." times={run("Next,", 7)} at={rel("Next,")} mode="dark" y={170} />
        <Die x={600} y={620} size={230} mode="dark" at={s3 + 2} pins={[1, 0, 1]} />
        <Die x={1320} y={620} size={230} mode="dark" at={s3 + 6} pins={[0, 1, 1]} fire={rel("TapeSend.") + 6} />
        {(() => {
          const p = ease(f, rel("asks"), 30);
          return <div style={{ position: "absolute", left: 740 + p * 380, top: 590, width: 64, height: 48, borderRadius: 6, border: `3px solid ${K.ink}`, opacity: Math.min(1, p * 4) }}><svg width={58} height={42} viewBox="0 0 58 42"><path d="M2 2 L29 24 L56 2" fill="none" stroke={K.ink} strokeWidth={3} /></svg></div>;
        })()}
        <Source mode="dark" at={rel("TapeSend.")} y={820}>TapeSend messages between circuit containers (TAP-10) · designed, waiting for TapeOut to list X Layer's hub</Source>
        <Illustration mode="dark" />
      </Shot>
    </>
  );
};

/** Close: lockup, tagline, URL, event. */
export const Close: React.FC = () => {
  const { rel, run, f } = useCue("close");
  const s2 = rel("Try") - 6;
  return (
    <>
      <Shot from={0} to={s2} mode="dark">
        <Lockup x="center" y={360} h={130} mode="dark" at={4} />
        <Line text="Neurons that earn, guard and prove." times={run("Neurons", 6)} at={rel("Neurons")} mode="dark" y={620} size={62} />
      </Shot>
      <Shot from={s2} mode="light">
        <div style={{ position: "absolute", left: 0, right: 0, top: 330, textAlign: "center", fontFamily: sans, fontSize: 120, letterSpacing: "-0.04em", color: K.inkDark, opacity: ease(f, rel("Try"), 12) }}>cerebr.xyz</div>
        <div style={{ position: "absolute", left: 0, right: 0, top: 560, display: "flex", justifyContent: "center", alignItems: "center", gap: 56, opacity: ease(f, rel("Try") + 16, 16) }}>
          <TapeOutMark h={70} color={K.inkDark} />
          <Img src={staticFile("brand/xlayer-logo-black.svg")} style={{ height: 44, width: "auto" }} />
        </div>
        <div style={{ position: "absolute", left: 0, right: 0, top: 700, textAlign: "center", fontFamily: mono, fontSize: 24, color: K.grayDark, opacity: ease(f, rel("Try") + 26, 16) }}>Built for X Layer TapeOut Accelerate · by NetLayer Labs</div>
      </Shot>
    </>
  );
};
