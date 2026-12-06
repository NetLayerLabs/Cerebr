# Lessons (rules for the next film)

Carried over from Truvian v3 and Qorva. All of them held here:

1. No vibecoded styling: no gradients, glows, grids, grain, coloured top rules or caption pills.
2. One idea per shot: one sentence and one object, with 2 to 4 hard cuts per scene, each on a spoken word.
3. Two grounds, one accent. Cerebr's near-black and off-white alternate. Lime appears only where a neuron fires or a check passes, red only on a refusal.
4. Tactile objects: split-flap counters for real numbers, rows that tick, the real product settling from a tilt.
5. One character, from the product's own mark. The neuron is drawn as a die built from the logo's geometry. It fires lime, rings red on a refusal, and morphs into the chip mark at the turn.
6. Real assets only, quoted from `data/`. Anything drawn is labelled.
7. Every sound has a visible cause.
8. Word cues are case-insensitive, and words repeat inside a line. Always pass the nth match.
9. Stills before renders.

Learned on this film:

10. **Never open on a date. This rule was already in the list and was still broken.** "December sixth, fifteen fifty-six UTC" was rejected again. Open on a hook a judge feels ("Your AI agent just spent money. Why did it say yes? And who could have said no?"). Then follow the arc teaser, problem, why this chain, the product, features. Show the live proof later, with its tx and time as a source line.
11. **A rewrite moves cues in other scenes.** Dropping the opening's Go broke the prove line ("The Go from the opening"). After changing any line, grep every scene for words that point back to it.
12. **The nth-match bug hides in plain sight.** "Neurons" first matched "compiles neurons", "The" first matched "the circuit", and "and" stole a later cut. Render a still at every cut after each timing change, and read the sheet.
13. **Music APIs end early.** Two scores asked for 169 s and 173 s faded out at about 163 s and padded the rest with silence. Measure the tail with `volumedetect` every time. End on a generated final hit that blooms into a chord, placed at the cut to the lockup, with the bed handing over to it.
14. **Size the score's sections from the timing.** `music.mjs` builds the composition plan from the scene starts in `src/timing.json`, so regenerate the music after every retime.
15. **Never claim a feature the live site does not serve.** The x402 API returned 404 on cerebr.xyz, so its line was rewritten around what is live (paid asks in USDT, the 90/10 split, royalties).
16. **Ask for real writes early.** The Accelerate contracts had 0 asks and 0 bounties at the start. The owner's guarded spend, paid ask and DeWEB publish turned illustrations into evidence. Plan around any price delay (here 1 hour) so the draft does not wait on it.
17. **Check a name's status before you show it.** 5.2.275.tape was unpaid with 0 paths. The live site was 39.2.275.tape. Open the gateway and read the record before putting a name on screen.
18. **The first gateway visit installs a service worker**, and the page is blank for about a second. Load the root first, then the app, and start the clip after the content paints (`startFrom` of about 45 frames).
19. **Zoom targets come from the frame you show, not the end state.** Pages scroll and expand after a click. Extract the footage frame at the shot's own time, draw a grid on it, and set the camera rect from that.
20. **Only one dropped feature, not the whole area.** Only the ArenaBounty prize was dropped. NeuralArena and duels stay core. Ask before cropping out UI that looks related.
21. **Some explorers time out from a headless browser** (the OKX explorer here). Have a fallback (OKLink, Sourcify) and still link the canonical explorer in `youtube.txt`.
22. **Some dashboards need a wallet** (the creator earnings page). Show the same facts from a public page (the model card's calls and revenue, the paid ask's replay), or ask the owner for a clip.
23. **Facts for a chain claim come from receipts.** "A block every second, fees of a few millionths of an OKB" is backed by 86,400 blocks in 86,400 s and the receipt of the film's own guarded spend, and both are shown on screen.
24. **Standard X accounts cap video at 2:20.** Say so when the film runs longer (this one is 2:46).
