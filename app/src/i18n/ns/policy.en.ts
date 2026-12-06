/**
 * Policy namespace (components/tools/PolicyTool.tsx, #tools/policy), English (the source).
 * Owned by the plain-words policy feature: every key starts with 'policy.'. policy.zh.ts must define exactly these keys.
 */
export const en = {
  'policy.title': 'Policy in plain words',
  'policy.lede':
    'Write the rule your agent wallet must follow. Cerebr turns it into a guardrail circuit, shows what it costs, and you tape it out. Templates only, no LLM: the same words always give the same circuit.',
  'policy.input': 'Your policy',
  'policy.placeholder': 'allow spends up to 5 USDT a day, only to my allowlist',
  'policy.examples': 'Try',
  'policy.clear': 'Clear',
  'policy.empty': 'Type a policy or pick an example.',
  'policy.noCpu': 'Switch to X Layer to build and tape out policies.',

  'policy.read': 'How Cerebr reads it',
  'policy.err.title': 'Cerebr could not read that yet.',
  'policy.err.try': 'Try one of these:',

  'policy.bits.title': 'The three guard bits',
  'policy.bits.lede': 'GuardedWallet computes these bits for every spend and asks the circuit. Output y = 1 approves the spend, y = 0 blocks it.',
  'policy.bit.0': 'Recipient is on the allowlist',
  'policy.bit.1': 'Amount is under the per-transaction cap',
  'policy.bit.2': 'Spent in the last 24 hours plus this amount is under the daily cap',
  'policy.bit.checked': 'checked',
  'policy.bit.ignored': 'ignored',

  'policy.circuit.title': 'The circuit',
  'policy.circuit.refOnly': '0 transistors, REF only',
  'policy.circuit.nand': 'Needs NAND',
  'policy.q.refs': 'REF calls',
  'policy.q.refsV': '{n} × circuit #{id}',
  'policy.q.burn': 'Transistors burned',
  'policy.q.nand': 'NAND gates (plain build)',
  'policy.q.fee': 'Tape-out fee',
  'policy.q.gas': 'Gas',
  'policy.q.total': 'Total',
  'policy.q.loading': 'Reading the circuits on this network…',
  'policy.truth': 'Truth table',
  'policy.sim': 'Simulated locally',

  'policy.act.title': 'Use it',
  'policy.act.existing': 'Already onchain as circuit #{id}. No tape-out needed.',
  'policy.act.configured': 'Matches the guard policy circuit #{id} configured for this network. No tape-out needed.',
  'policy.act.open': 'Open it',
  'policy.act.tape': 'Tape out this policy',
  'policy.act.taping': 'Taping out…',
  'policy.act.txLabel': 'Tape out the guard policy',
  'policy.act.made': 'Taped out as circuit #{id}.',
  'policy.act.connect': 'Connect a wallet to tape out.',
  'policy.act.refNote': 'A REF-only circuit burns no transistors, so it can be taped out even though the NAND supply is sealed. You pay the tape-out fee and gas.',
  'policy.act.nandNote': 'The AND and OR circuits this policy composes are not on this network, so it needs NAND. The transistor supply is sealed: buy NAND from holders first.',
  'policy.act.guard': 'Create a guarded wallet with this policy',
  'policy.act.guardNote': 'Opens the wallet guardrail with the policy circuit and the caps filled in.',
  'policy.act.guardNoCircuit': 'Tape out the policy first, or the guard form opens without a policy circuit.',
  'policy.act.allowlistNote': 'After you create the wallet, add your recipients to its allowlist in the guard panel.',

  'policy.weak.warn': 'This policy uses OR with your allowlist: a recipient outside the allowlist is still paid whenever the other check passes. Your allowlist alone does not protect this wallet.',
  'policy.weak.confirm': 'I understand that recipients outside my allowlist can be paid under this policy.',
  'policy.weak.needed': 'Tick the box to tape out this policy or create a wallet with it.',

  'policy.draft.applied': 'Filled in from your plain-words policy: "{text}". Check every field before you create the wallet.',
}
