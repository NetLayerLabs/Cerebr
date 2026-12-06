import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { Die, K, Lockup, Pill } from "./ui/kit";
import { TapeOutMark } from "./scenes/A";
import { mono, sans } from "./theme";

/** The 1920x1080 thumbnail, in the film's look: the neuron die firing, the lockup, the tagline, what is live. */
export const Poster: React.FC = () => (
  <AbsoluteFill style={{ background: K.black, fontFamily: sans, color: K.ink }}>
    <Die x={470} y={500} size={460} mode="dark" at={-200} pins={[1, 1, 0]} fire={-100} />
    <Lockup x={860} y={270} h={120} mode="dark" at={-200} />
    <div style={{ position: "absolute", left: 864, top: 450, width: 980, fontSize: 82, letterSpacing: "-0.035em", lineHeight: 1.08 }}>
      Neurons that <span style={{ color: K.lime }}>earn, guard and prove.</span>
    </div>
    <div style={{ position: "absolute", left: 864, top: 680, display: "flex", gap: 18 }}>
      <Pill mode="dark" tone="ok" style={{ fontSize: 26, padding: "12px 24px", whiteSpace: "nowrap" }}>live on X Layer mainnet</Pill>
      <Pill mode="dark" style={{ fontSize: 26, padding: "12px 24px", whiteSpace: "nowrap" }}>paid asks · guarded wallets</Pill>
    </div>
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 70, display: "flex", justifyContent: "center", alignItems: "center", gap: 30 }}>
      <TapeOutMark h={40} color={K.ink} />
      <Img src={staticFile("brand/xlayer-logo-white.svg")} style={{ height: 30, width: "auto", opacity: 0.9 }} />
      <span style={{ fontFamily: mono, fontSize: 24, color: K.grayDark }}>X Layer TapeOut Accelerate · cerebr.xyz</span>
    </div>
  </AbsoluteFill>
);
