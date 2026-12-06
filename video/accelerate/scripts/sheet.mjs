// Tiles out/stills/f<frame>.png into one contact sheet: node scripts/sheet.mjs out.jpg 106 263 ...
import { execFileSync } from "node:child_process";
const [out, ...frames] = process.argv.slice(2);
const cols = 4, w = 960, h = 540;
const args = frames.flatMap((f) => ["-i", `out/stills/f${f}.png`]);
const lay = frames.map((_, i) => `${(i % cols) * w}_${Math.floor(i / cols) * h}`).join("|");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args, "-filter_complex", `xstack=inputs=${frames.length}:layout=${lay}:fill=gray`, "-frames:v", "1", "-q:v", "3", out]);
console.log(out);
