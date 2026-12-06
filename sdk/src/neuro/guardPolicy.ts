// Wallet guardrail policy (src/guard/GuardedWallet.sol): a 3-input AND over the wallet's checks.
//   bit0 = recipient is allowlisted, bit1 = amount <= perTxCap, bit2 = spentToday + amount <= dailyCap
//   output bit0 = 1 approves the spend.
//
// Two builds of the same function:
//  - guardPolicyCircuit: plain NAND (a 3-input AND neuron), costs transistors to tape out;
//  - guardPolicyRefCircuit: two REFs to the taped-out 2-input AND (catalog 'and-neuron', Cerebr
//    circuit #1): AND(AND(x0, x1), x2). REF burns no transistors, so it can be taped out even though
//    the NAND supply is sealed. Encode it with guardPolicyNetlist(XLAYER_AND_CIRCUIT).

import { NetlistBuilder, encodeHex, type BuildOptions, type Netlist, type RefSpec, type RefTarget } from './netlist.ts';
import { thresholdNeuronCircuit, type NeuralCircuit } from './library.ts';

export const GUARD_PINS = [
  { key: 'allowlisted', label: 'Allowlisted recipient' },
  { key: 'underPerTx', label: 'Under per-transaction cap' },
  { key: 'underDaily', label: 'Under daily cap' },
] as const;

/** Cerebr circuit #1 (AND Neuron, 2 in, 1 out) on the Cerebr processor, X Layer mainnet. */
export const XLAYER_AND_CIRCUIT: RefTarget = { cpu: '0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF', circuitId: 1n };

const meta = {
  description: 'Approves a spend only when the recipient is allowlisted, the amount is under the per-transaction cap and the day total stays under the daily cap: y = x0 AND x1 AND x2.',
  story: 'The agent proposes, the circuit disposes: three checks, one wire to the wallet.',
  inputs: GUARD_PINS.map((p) => p.key),
};

export const guardPolicyCircuit: NeuralCircuit = thresholdNeuronCircuit([1, 1, 1], 3, {
  id: 'guard-policy',
  name: 'Wallet Guard Policy',
  ...meta,
});

function refBuild(and: RefSpec, opts: BuildOptions = {}): Netlist {
  const b = new NetlistBuilder(3);
  const [x0, x1, x2] = b.inputs();
  const [a] = b.ref(and, [x0, x1], 1);
  const [y] = b.ref(and, [a, x2], 1);
  // The last REF's output is already the last signal: 'direct' adds no gate (REF-only netlist).
  return b.build([y], { ...opts, mode: opts.mode ?? 'direct' });
}

export const guardPolicyRefCircuit: NeuralCircuit = {
  id: 'guard-policy-ref',
  name: 'Wallet Guard Policy (REF-composed)',
  ...meta,
  outputs: ['y'],
  kind: 'combinational',
  deps: ['and-neuron'],
  build: (opts) => refBuild({ placeholder: 'and-neuron' }, opts),
  reference: (x) => [x[0] & x[1] & x[2]],
};

/**
 * The policy netlist ready for tapeout(nl, 3, 1). With a deployed 2-input AND circuit it is the
 * REF-only variant (0 NAND); without one it is the plain NAND variant.
 */
export function guardPolicyNetlist(andTarget?: RefTarget, opts: BuildOptions = {}): { netlist: Netlist; hex: `0x${string}`; nIn: 3; nOut: 1 } {
  const netlist = andTarget ? refBuild(andTarget, opts) : guardPolicyCircuit.build({ mode: 'direct', ...opts });
  return { netlist, hex: encodeHex(netlist), nIn: 3, nOut: 1 };
}

/** The eval() input value: bit0 allowlisted, bit1 underPerTx, bit2 underDaily. */
export function guardPolicyInputs(c: { allowlisted: boolean; underPerTx: boolean; underDaily: boolean }): number {
  return (c.allowlisted ? 1 : 0) | (c.underPerTx ? 2 : 0) | (c.underDaily ? 4 : 0);
}

export function guardPolicyApproves(bits: number): boolean {
  return (bits & 7) === 7;
}
