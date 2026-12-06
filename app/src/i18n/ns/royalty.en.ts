/**
 * Royalty namespace (components/models/RoyaltyPanel.tsx, the royalty parts of ModelPage / ModelList), English (the source).
 * Owned by the Models royalty feature: every key starts with 'royalty.'. royalty.zh.ts must define exactly these keys.
 */
export const en = {
  'royalty.title': 'Royalty tree',
  'royalty.intro':
    'When this model REFs other circuits, a RoyaltySplitter can share part of its earnings with them. The owner moves the circuit NFT into its own splitter, CerebrOracle pays the creator share of every paid ask to the splitter, and the splitter credits a fixed share to whoever owns each upstream circuit. No change to the oracle, no admin, pull payments only. Royalties are voluntary: the manager can take the NFT back at any time, and only earnings already credited to the splitter stay shared.',
  'royalty.nd': 'RoyaltySplitterFactory has no address on {chain} in this build. The REF tree below is read from the netlist; royalties turn on once the factory is deployed and configured.',

  'royalty.state.active': 'Royalties on',
  'royalty.state.waiting': 'Step 2 pending',
  'royalty.state.off': 'No royalties',

  'royalty.up.title': 'Upstream (circuits this model REFs)',
  'royalty.up.none': 'This model REFs no other circuit on this CPU, so there is no one upstream to share with.',
  'royalty.up.foreign': '{n} REF(s) point to another CPU and are never paid by a splitter.',
  'royalty.up.parseError': 'Could not read the REF list from the netlist: {msg}',
  'royalty.up.circuit': 'Circuit',
  'royalty.up.owner': 'Owner now',
  'royalty.up.owed': 'Owner is owed',
  'royalty.up.share': 'Share per call',
  'royalty.up.perUsdt': '{amount} per 1 USDT',
  'royalty.down.title': 'Used by (models that REF this circuit)',
  'royalty.down.none': 'No circuit on this CPU REFs this one yet.',

  'royalty.s.address': 'Splitter',
  'royalty.s.manager': 'Manager',
  'royalty.s.bps': 'Shared upstream',
  'royalty.s.bpsV': '{pct} of every claim, split equally among {n} circuit(s)',
  'royalty.s.holds': 'Holds the circuit',
  'royalty.s.yes': 'yes, the oracle pays the splitter',
  'royalty.s.no': 'no, the circuit has not been moved in yet',
  'royalty.s.pending': 'Waiting in the oracle',
  'royalty.s.managerOwed': 'Owed to the manager',
  'royalty.s.mine': 'Yours to withdraw',

  'royalty.distribute': 'Distribute',
  'royalty.distributeTx': 'Distribute royalties of model #{id}',
  'royalty.distributeNote': 'Anyone can call distribute(). It claims the splitter earnings from CerebrOracle (plus any USDT sent to the splitter) and credits each upstream owner and the manager. Nothing moves until each one withdraws.',
  'royalty.voluntary':
    'Royalties are voluntary. The manager can take the circuit NFT back at any time, and from then on the oracle pays the manager directly. Earnings the oracle already credited to the splitter stay shared: anyone can still call Distribute for them.',
  'royalty.withdraw': 'Withdraw {amount} USDT',
  'royalty.withdrawTx': 'Withdraw royalties from model #{id}',

  'royalty.enable.title': 'Enable royalties',
  'royalty.enable.lede': 'Share part of this model income with the circuits it is built on. It takes two transactions:',
  'royalty.enable.step1': 'Create your splitter. RoyaltySplitterFactory.create records the REF list from the netlist and the share you pick. You become its manager.',
  'royalty.enable.step2': 'Move the circuit NFT into the splitter. From then on CerebrOracle pays the creator share to the splitter.',
  'royalty.enable.warn':
    'After step 2 the splitter is the owner of the circuit onchain. You stay in control as its manager: you set the price through the splitter, and you can take the NFT back at any time with "Take the circuit back". Earnings already in the oracle under your address stay yours.',
  'royalty.enable.bps': 'Share for upstream (%, at most {max})',
  'royalty.enable.badBps': 'Enter a share between 0.01% and {max}.',
  'royalty.enable.preview': 'Of every 1 USDT the splitter claims: {each} USDT to each of {n} upstream owner(s), {rest} USDT to you.',
  'royalty.enable.noUpstream': 'There is nothing to share: this model REFs no other circuit on this CPU.',
  'royalty.enable.tooMany': 'This model REFs {n} distinct circuits; a splitter accepts at most {max}.',
  'royalty.enable.replaces': 'An earlier splitter ({addr}) belongs to a previous owner. Create your own; do not move the circuit into theirs.',
  'royalty.enable.create': 'Step 1: create the splitter',
  'royalty.enable.createTx': 'Create the royalty splitter for model #{id}',
  'royalty.enable.notOwner': 'Only the owner of this circuit can enable royalties. It has not been enabled.',

  'royalty.step2.title': 'Step 2: move the circuit into the splitter',
  'royalty.step2.body': 'Your splitter {addr} exists but does not hold circuit #{id} yet, so the oracle still pays you directly.',
  'royalty.step2.btn': 'Move circuit #{id} into the splitter',
  'royalty.step2.tx': 'Move circuit #{id} into its royalty splitter',
  'royalty.step2.otherOwner': 'The splitter does not hold this circuit. Only its current owner can move it in.',

  'royalty.back.title': 'Take the circuit back',
  'royalty.back.body': 'withdrawCircuit(to) sends the NFT back to your connected wallet (a plain transfer, so a multisig or smart account works too). New royalties stop and the oracle pays you directly again. Earnings the oracle already credited to the splitter stay shared: Distribute still splits them afterwards.',
  'royalty.back.btn': 'Take circuit #{id} back',
  'royalty.back.tx': 'Take circuit #{id} back from its splitter',

  'royalty.price.title': 'Set price via splitter',
  'royalty.price.note': 'The circuit is owned by its royalty splitter, so the price is set through the splitter (it forwards to CerebrOracle.setPrice). You can do this as its manager.',
  'royalty.price.tx': 'Set the price of model #{id} to {price} USDT via its splitter',

  'royalty.creatorSplitter': 'Royalty splitter (manager: {who})',
  'royalty.badge': 'Upstream royalties',
  'royalty.badgeTitle': 'This model shares part of its earnings with the circuits it REFs.',
}
