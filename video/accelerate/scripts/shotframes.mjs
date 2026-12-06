// Prints the absolute frame just before each hard cut (and the scene end) for stills.mjs.
import { readFileSync } from "node:fs";
const T = JSON.parse(readFileSync(new URL("../src/timing.json", import.meta.url)));
const CUTS = {
  open: [["Why"], ["And"]], problem: [["Freysa"], ["A"], ["Nothing"]], tapeout: [["a"], ["Each"], ["Anyone"], ["and", 2]],
  turn: [["Neurons", 1]], how: [["Cerebr"], ["That"], ["For"], ["and"]], earn: [["A"], ["A", 2], ["Royalties"]],
  bounty: [["Post"], ["Solvers"], ["No"], ["After"]], guard: [["Give"], ["Write"], ["Every"], ["If"]], prove: [["Paste"], ["Our"]],
  live: [["Built"], ["fourteen"], ["two"]], unique: [["Every"], ["A", 1], ["And"]], next: [["The"], ["Next,"]], close: [["Try"]],
};
const clean = (w) => w.toLowerCase().replace(/[^a-z0-9']/g, "");
const out = [];
for (const s of T.scenes) {
  const words = s.lines.flatMap((l) => l.words);
  const cuts = (CUTS[s.id] || []).map(([w, n = 0]) => words.filter((x) => clean(x.word) === clean(w))[n].start - 6);
  for (const c of cuts) out.push(c - 3);
  out.push(s.from + s.durationInFrames - 3);
}
console.log(out.join(" "));
