// Sound effects via ElevenLabs /v1/sound-generation. Skips files that already exist.
//   node scripts/sfx.mjs                 all missing
//   ONLY=stamp,impact node scripts/sfx.mjs   force regenerate some
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, post, retry } from "./env.mjs";

const SFX = {
  tick: ["Single crisp clock tick, close, dry, short", 0.5],
  whoosh: ["Soft fast airy whoosh, smooth cinematic transition, no music", 1.0],
  swoosh_up: ["Quick rising digital swoosh, bright and clean, UI transition, no music", 0.9],
  click: ["Soft modern UI click, single, clean, short", 0.5],
  pop: ["Soft clean UI pop, single, short, subtle", 0.5],
  stamp: ["Firm heavy rubber stamp hit on paper, single, close, dry, decisive", 0.7],
  riser: ["Tension riser, rising airy synth swell building to a peak, cinematic, no drums", 3],
  impact: ["Deep clean cinematic impact with a warm sub tail, modern, single hit", 2],
  chime: ["Bright clean confirmation chime, two soft ascending notes, modern, short tail", 1.5],
  denied: ["Low firm digital access denied buzz, single, clean, short", 0.8],
  glitch: ["Short soft digital glitch blip, crisp, single", 0.6],
  print: ["Short thermal receipt printer printing a few lines, close, clean, quiet", 1.5],
  ping: ["Soft network ping, a gentle electronic blip like a node connecting, clean, short", 0.5],
  seal: ["Satisfying soft mechanical lock click, like a seal being set, clean, short", 0.6],
  coin: ["A single small coin drop on a hard surface, clean, short", 0.6],
  typing: ["Fast soft keyboard typing on a laptop, close, dry, no music", 2.0],
  fire: ["A tiny crisp electric spark, a single neuron firing, short, clean, dry", 0.5],
  relay: ["A small mechanical relay switch clicking on, crisp, close, single", 0.5],
  finale: ["Film score ending: one clean bright electronic hit with a soft low boom, blooming into a warm sustained major chord of analog synth pads that rings out and decays slowly to silence, minimal, no drums, no vocals", 12],
};

const dir = join(ROOT, "public/audio/sfx");
mkdirSync(dir, { recursive: true });
const only = process.env.ONLY ? process.env.ONLY.split(",") : null;

for (const [name, [text, dur]] of Object.entries(SFX)) {
  const f = join(dir, `${name}.mp3`);
  if (only ? !only.includes(name) : existsSync(f)) { console.log(`${name}: skip`); continue; }
  try {
    const buf = await retry(async () => {
      const res = await post("/sound-generation?output_format=mp3_44100_128", { text, duration_seconds: dur, prompt_influence: 0.5 });
      return Buffer.from(await res.arrayBuffer());
    });
    writeFileSync(f, buf);
    console.log(`${name}: ${(buf.length / 1024).toFixed(0)}kb`);
  } catch (e) { console.error(`${name}: FAILED ${e.message}`); }
}
