#!/usr/bin/env node
// cerebr: command-line front end of the Cerebr SDK.
//
//   node sdk/src/cli/cerebr.ts compile <circuit>           netlist hex + gate counts (+ --verify)
//   node sdk/src/cli/cerebr.ts quote <circuit>             NAND count, fee and gas (OKB, USDT with --okb-usd)
//   node sdk/src/cli/cerebr.ts ask <circuitId> <bits>      read-only eval() through an RPC
//   node sdk/src/cli/cerebr.ts tapeout <circuit>           dry run: prints the tapeout calldata
//   node sdk/src/cli/cerebr.ts bnn <model.json>            compile a cerebr-bnn/1 model
//
// <circuit> is a catalog id (and-neuron, threshold-neuron, ...), one of risk-scorer, spam-neuron,
// guard-policy, guard-policy-ref, or a path to a cerebr-bnn/1 JSON file.
// Nothing is ever sent without `tapeout --send --rpc <url> --yes` and PRIVATE_KEY in the environment;
// X Layer mainnet (chain 196 on a non-local RPC) additionally needs --mainnet.

import { readFileSync, existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { CATALOG, verifyCircuit, type NeuralCircuit } from '../neuro/library.ts';
import { encodeHex, type Netlist, type RefTarget } from '../neuro/netlist.ts';
import { riskScorerCircuit } from '../neuro/risk.ts';
import { spamNeuronCircuit } from '../neuro/moderation.ts';
import { guardPolicyCircuit, guardPolicyRefCircuit } from '../neuro/guardPolicy.ts';
import { bnnToCircuit, parseBnn } from '../neuro/bnn.ts';
import type { OutputMode } from '../neuro/netlist.ts';

const PROCESSOR = '0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF';
const XLAYER_RPC = 'https://rpc.xlayer.tech';
/** Reference values from TAPEOUT.md section 6 (read live with --rpc). */
const TAPEOUT_FEE_WEI = 1_300_000_000_000_000n; // 0.0013 OKB
const MINT_PRICE_WEI = 10_000_000_000_000n; // 0.00001 OKB per transistor (reference: the supply is sealed)
const DEFAULT_GAS_PRICE_WEI = 20_000_000n; // 0.02 gwei

const EXTRA: NeuralCircuit[] = [riskScorerCircuit, spamNeuronCircuit, guardPolicyCircuit, guardPolicyRefCircuit];

const HELP = `cerebr <command> [options]

Commands
  compile <circuit>          Compile to a TapeOut netlist (hex) and print gate counts
  quote <circuit>            NAND/LATCH/REF counts, tape-out fee and gas in OKB (and USDT with --okb-usd)
  ask <circuitId> <bits>     eval() a taped-out circuit (read-only); bits like 11001 (input 0 first)
  tapeout <circuit>          Print tapeout(nl, nIn, nOut) calldata (dry run)
  bnn <model.json>           Compile a cerebr-bnn/1 binarized network
  list                       List the circuits this CLI knows by name

<circuit>: a catalog id, risk-scorer, spam-neuron, guard-policy, guard-policy-ref, or a .json BNN file

Options
  --mode direct|buffered     Output placement (default direct, as used for the mainnet catalog)
  --cpu <address>            Circuits contract for REF targets and ask (default Cerebr ${PROCESSOR})
  --rpc <url>                JSON-RPC endpoint (ask default ${XLAYER_RPC})
  --verify                   Exhaustively check the netlist against the reference model
  --okb-usd <price>          OKB price in USD, to show costs in USDT
  --gas-price-gwei <n>       Gas price for quotes (default 0.02, or live with --rpc)
  --json                     Machine-readable output
  --send --yes               (tapeout) broadcast with PRIVATE_KEY; needs --rpc; --mainnet for X Layer
`;

function die(msg: string): never {
  process.stderr.write(`cerebr: ${msg}\n`);
  process.exit(1);
}

function okb(wei: bigint): string {
  const s = wei.toString().padStart(19, '0');
  const int = s.slice(0, -18);
  const frac = s.slice(-18).replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

function loadCircuit(name: string): NeuralCircuit {
  const c = [...CATALOG, ...EXTRA].find((x) => x.id === name);
  if (c) return c;
  if (name.endsWith('.json') || existsSync(name)) {
    if (!existsSync(name)) die(`no such file: ${name}`);
    return bnnToCircuit(parseBnn(readFileSync(name, 'utf8')));
  }
  die(`unknown circuit "${name}" (try: cerebr list)`);
}

/** REF placeholders are catalog ids; the mainnet catalog is circuits #1-#14 in CATALOG order. */
function refsFor(cpu: string) {
  return (placeholder: string): RefTarget | undefined => {
    const i = CATALOG.findIndex((c) => c.id === placeholder);
    return i < 0 ? undefined : { cpu, circuitId: BigInt(i + 1) };
  };
}

interface Compiled {
  circuit: NeuralCircuit;
  netlist: Netlist;
  hex: `0x${string}`;
}

function compile(c: NeuralCircuit, mode: OutputMode, cpu: string): Compiled {
  const netlist = c.build({ mode });
  const hex = encodeHex(netlist, refsFor(cpu));
  return { circuit: c, netlist, hex };
}

function parseBits(args: string[], nIn?: number): number[] {
  const s = args.join('').replace(/[\s,]/g, '');
  if (!/^[01]*$/.test(s)) die(`bits must be 0/1 characters, got "${args.join(' ')}"`);
  const bits = [...s].map(Number);
  if (nIn !== undefined && bits.length > nIn) die(`circuit has ${nIn} inputs, got ${bits.length} bits`);
  while (nIn !== undefined && bits.length < nIn) bits.push(0);
  return bits;
}

function packBits(bits: number[]): `0x${string}` {
  const bytes = new Uint8Array(Math.ceil(bits.length / 8));
  bits.forEach((b, i) => { if (b) bytes[i >> 3] |= 1 << (i & 7); });
  return `0x${Buffer.from(bytes).toString('hex')}`;
}

function unpackBits(hex: string, n: number): number[] {
  const bytes = Buffer.from(hex.replace(/^0x/, ''), 'hex');
  return Array.from({ length: n }, (_, i) => (bytes[i >> 3] >> (i & 7)) & 1);
}

function isLocalRpc(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
  } catch {
    return false;
  }
}

function print(json: boolean, obj: Record<string, unknown>, text: string) {
  if (json) process.stdout.write(`${JSON.stringify(obj, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2)}\n`);
  else process.stdout.write(`${text}\n`);
}

function counts(n: Netlist) {
  return { nIn: n.nIn, nOut: n.nOut, nand: n.counts.nand, latch: n.counts.latch, ref: n.counts.ref, elements: n.counts.elements };
}

async function main() {
  const { values: o, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      mode: { type: 'string', default: 'direct' },
      cpu: { type: 'string', default: PROCESSOR },
      rpc: { type: 'string' },
      verify: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      'okb-usd': { type: 'string' },
      'gas-price-gwei': { type: 'string' },
      send: { type: 'boolean', default: false },
      yes: { type: 'boolean', default: false },
      mainnet: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [cmd, ...rest] = positionals;
  if (!cmd || o.help || cmd === 'help') {
    process.stdout.write(HELP);
    return;
  }
  const mode = o.mode as OutputMode;
  if (mode !== 'direct' && mode !== 'buffered') die('--mode must be direct or buffered');
  const cpu = o.cpu!;
  if (!/^0x[0-9a-fA-F]{40}$/.test(cpu)) die(`bad --cpu address ${cpu}`);

  switch (cmd) {
    case 'list': {
      const rows = [...CATALOG, ...EXTRA].map((c) => ({ id: c.id, name: c.name, nIn: c.inputs.length, nOut: c.outputs.length }));
      print(o.json!, { circuits: rows }, rows.map((r) => `${r.id.padEnd(20)} ${r.nIn}->${r.nOut}  ${r.name}`).join('\n'));
      return;
    }
    case 'compile':
    case 'bnn': {
      if (!rest[0]) die(`usage: cerebr ${cmd} <${cmd === 'bnn' ? 'model.json' : 'circuit'}>`);
      const c = cmd === 'bnn' ? bnnToCircuit(parseBnn(readFileSync(rest[0], 'utf8'))) : loadCircuit(rest[0]);
      const r = compile(c, mode, cpu);
      const v = o.verify ? verifyCircuit(c, { mode }) : undefined;
      const k = counts(r.netlist);
      print(o.json!, { id: c.id, name: c.name, ...k, deps: c.deps, netlist: r.hex, verified: v ? { ok: v.ok, cases: v.cases } : undefined },
        [`${c.name} (${c.id})`, `  pins     ${k.nIn} in, ${k.nOut} out`, `  gates    ${k.nand} NAND, ${k.latch} LATCH, ${k.ref} REF`,
          ...(c.deps.length ? [`  REF deps ${c.deps.join(', ')} on ${cpu}`] : []),
          ...(v ? [`  verified ${v.ok ? 'ok' : 'FAILED'} (${v.cases} cases)`] : []), `  netlist  ${r.hex}`].join('\n'));
      if (v && !v.ok) process.exitCode = 2;
      return;
    }
    case 'quote': {
      if (!rest[0]) die('usage: cerebr quote <circuit>');
      const c = loadCircuit(rest[0]);
      const r = compile(c, mode, cpu);
      const k = counts(r.netlist);
      let fee = TAPEOUT_FEE_WEI;
      let gasPrice = o['gas-price-gwei'] !== undefined ? BigInt(Math.round(Number(o['gas-price-gwei']) * 1e9)) : DEFAULT_GAS_PRICE_WEI;
      let live = false;
      if (o.rpc) {
        const { createPublicClient, http } = await import('viem');
        const { circuitsAbi } = await import('../tapeout/abi.ts');
        const pc = createPublicClient({ transport: http(o.rpc) });
        fee = await pc.readContract({ address: cpu as `0x${string}`, abi: circuitsAbi, functionName: 'TAPEOUT_FEE' });
        if (o['gas-price-gwei'] === undefined) gasPrice = await pc.getGasPrice();
        live = true;
      }
      const gas = 210_000n + 2_900n * BigInt(k.nand + k.latch) + 20_000n * BigInt(k.ref);
      const gasCost = gas * gasPrice;
      const transistors = BigInt(k.nand + k.latch);
      const transistorRef = transistors * MINT_PRICE_WEI;
      const total = fee + gasCost;
      const usd = o['okb-usd'] !== undefined ? Number(o['okb-usd']) : undefined;
      if (usd !== undefined && !(usd > 0)) die('--okb-usd must be a positive number');
      const toUsdt = (wei: bigint) => (usd === undefined ? undefined : ((Number(wei) / 1e18) * usd).toFixed(6));
      const q = {
        id: c.id, ...k, live,
        tapeoutFeeOkb: okb(fee), gasEstimate: gas, gasPriceWei: gasPrice, gasOkb: okb(gasCost), totalOkb: okb(total),
        transistorsNeeded: transistors, transistorReferenceOkb: okb(transistorRef),
        totalUsdt: toUsdt(total), transistorReferenceUsdt: toUsdt(transistorRef),
        note: transistors === 0n
          ? 'REF-only: burns no transistors.'
          : 'The NAND/LATCH supply cap is sealed: acquire these transistors from existing holders (circuit market or a drop) before tape-out. The reference value is the original mint price.',
      };
      print(o.json!, q, [
        `${c.name} (${c.id})${live ? ' [live fees]' : ' [reference fees, use --rpc for live]'}`,
        `  gates          ${k.nand} NAND, ${k.latch} LATCH, ${k.ref} REF`,
        `  transistors    ${transistors} to burn (reference ${okb(transistorRef)} OKB${q.transistorReferenceUsdt ? ` = ${q.transistorReferenceUsdt} USDT` : ''})`,
        `  tape-out fee   ${okb(fee)} OKB`,
        `  gas            ~${gas} at ${Number(gasPrice) / 1e9} gwei = ${okb(gasCost)} OKB`,
        `  total (fee+gas) ${okb(total)} OKB${q.totalUsdt ? ` = ${q.totalUsdt} USDT` : ''}`,
        `  ${q.note}`,
      ].join('\n'));
      return;
    }
    case 'ask': {
      if (!rest[0] || !/^\d+$/.test(rest[0])) die('usage: cerebr ask <circuitId> <bits>');
      const id = BigInt(rest[0]);
      const { createPublicClient, http } = await import('viem');
      const { circuitsAbi } = await import('../tapeout/abi.ts');
      const pc = createPublicClient({ transport: http(o.rpc ?? XLAYER_RPC) });
      const [nIn, nOut, nState, gateCount] = await pc.readContract({ address: cpu as `0x${string}`, abi: circuitsAbi, functionName: 'circuitInfo', args: [id] });
      if (nState > 0) die(`circuit #${id} has ${nState} state bits: eval() reverts, use step()`);
      const bits = parseBits(rest.slice(1), nIn);
      const input = packBits(bits);
      const out = await pc.readContract({ address: cpu as `0x${string}`, abi: circuitsAbi, functionName: 'eval', args: [id, input] });
      const outBits = unpackBits(out, nOut);
      print(o.json!, { circuitId: id, nIn, nOut, gateCount, inputs: bits, input, output: out, outputs: outBits },
        `#${id} (${nIn} in, ${nOut} out, ${gateCount} gates)  eval(${bits.join('')}) = ${outBits.join('')}`);
      return;
    }
    case 'tapeout': {
      if (!rest[0]) die('usage: cerebr tapeout <circuit>');
      const c = loadCircuit(rest[0]);
      const r = compile(c, mode, cpu);
      const { encodeFunctionData } = await import('viem');
      const { circuitsAbi } = await import('../tapeout/abi.ts');
      const data = encodeFunctionData({ abi: circuitsAbi, functionName: 'tapeout', args: [r.hex, r.netlist.nIn, r.netlist.nOut] });
      const k = counts(r.netlist);
      if (!o.send) {
        print(o.json!, { id: c.id, to: cpu, value: TAPEOUT_FEE_WEI, data, ...k, dryRun: true },
          [`Dry run: ${c.name} (${c.id}), ${k.nand} NAND, ${k.latch} LATCH, ${k.ref} REF`, `  to     ${cpu}`, `  value  TAPEOUT_FEE() (reference ${okb(TAPEOUT_FEE_WEI)} OKB)`, `  data   ${data}`,
            '  Nothing was sent. To broadcast: --send --rpc <url> --yes with PRIVATE_KEY set.'].join('\n'));
        return;
      }
      if (!o.rpc) die('--send needs --rpc <url>');
      if (!o.yes) die('--send needs an explicit --yes');
      const pk = process.env.PRIVATE_KEY;
      if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) die('--send needs PRIVATE_KEY (0x + 64 hex) in the environment');
      const { createPublicClient, createWalletClient, http } = await import('viem');
      const { privateKeyToAccount } = await import('viem/accounts');
      const pc = createPublicClient({ transport: http(o.rpc) });
      const chainId = await pc.getChainId();
      if (chainId === 196 && !isLocalRpc(o.rpc) && !o.mainnet) die('refusing to send to X Layer mainnet (chain 196) without --mainnet');
      const account = privateKeyToAccount(pk as `0x${string}`);
      const value = await pc.readContract({ address: cpu as `0x${string}`, abi: circuitsAbi, functionName: 'TAPEOUT_FEE' });
      const wc = createWalletClient({ account, transport: http(o.rpc) });
      const { request } = await pc.simulateContract({ account, address: cpu as `0x${string}`, abi: circuitsAbi, functionName: 'tapeout', args: [r.hex, r.netlist.nIn, r.netlist.nOut], value });
      const hash = await wc.writeContract({ ...request, chain: null });
      const rc = await pc.waitForTransactionReceipt({ hash });
      print(o.json!, { hash, status: rc.status, block: rc.blockNumber, gasUsed: rc.gasUsed }, `sent ${hash}: ${rc.status} in block ${rc.blockNumber} (${rc.gasUsed} gas)`);
      return;
    }
    default:
      die(`unknown command "${cmd}" (see cerebr help)`);
  }
}

main().catch((e) => die((e as Error).message ?? String(e)));
