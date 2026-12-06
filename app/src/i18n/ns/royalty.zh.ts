import type { en } from './royalty.en.ts'

/** Royalty namespace, Simplified Chinese. Must define exactly the keys of royalty.en.ts. */
export const zh: Record<keyof typeof en, string> = {
  'royalty.title': '版税树',
  'royalty.intro':
    '当这个模型 REF 了其他电路时，RoyaltySplitter 可以把它的一部分收入分给这些电路。所有者把电路 NFT 转入自己的分账合约，CerebrOracle 会把每次付费调用的创作者分成付给分账合约，分账合约再按固定比例记给每个上游电路当前的持有者。无需修改预言机，没有管理员，全部采用拉取式支付。版税是自愿的：管理者随时可以取回 NFT，只有已经记入分账合约的收入会继续按比例分配。',
  'royalty.nd': '本版本中 RoyaltySplitterFactory 在 {chain} 上还没有地址。下方的 REF 树直接从网表读取；工厂部署并配置后即可开启版税。',

  'royalty.state.active': '版税已开启',
  'royalty.state.waiting': '待完成第 2 步',
  'royalty.state.off': '未开启版税',

  'royalty.up.title': '上游（本模型 REF 的电路）',
  'royalty.up.none': '本模型没有 REF 本 CPU 上的其他电路，因此没有可分享的上游。',
  'royalty.up.foreign': '有 {n} 个 REF 指向其他 CPU，分账合约不会向它们付款。',
  'royalty.up.parseError': '无法从网表读取 REF 列表：{msg}',
  'royalty.up.circuit': '电路',
  'royalty.up.owner': '当前持有者',
  'royalty.up.owed': '所有者应得',
  'royalty.up.share': '每次调用分成',
  'royalty.up.perUsdt': '每 1 USDT 得 {amount}',
  'royalty.down.title': '被引用（REF 本电路的模型）',
  'royalty.down.none': '本 CPU 上还没有电路 REF 这个电路。',

  'royalty.s.address': '分账合约',
  'royalty.s.manager': '管理者',
  'royalty.s.bps': '分给上游',
  'royalty.s.bpsV': '每次领取的 {pct}，由 {n} 个电路平分',
  'royalty.s.holds': '持有电路',
  'royalty.s.yes': '是，预言机向分账合约付款',
  'royalty.s.no': '否，电路尚未转入',
  'royalty.s.pending': '预言机中待分配',
  'royalty.s.managerOwed': '管理者应得',
  'royalty.s.mine': '你可提取',

  'royalty.distribute': '分配',
  'royalty.distributeTx': '分配模型 #{id} 的版税',
  'royalty.distributeNote': '任何人都可以调用 distribute()。它从 CerebrOracle 领取分账合约的收入（以及直接转入分账合约的 USDT），并记给每个上游持有者和管理者。在各方自行提取之前，资金不会转出。',
  'royalty.voluntary': '版税是自愿的。管理者随时可以取回电路 NFT，此后预言机直接向管理者付款。预言机已经记入分账合约的收入仍会按比例分配：任何人之后都可以为这部分收入调用“分配”。',
  'royalty.withdraw': '提取 {amount} USDT',
  'royalty.withdrawTx': '从模型 #{id} 提取版税',

  'royalty.enable.title': '开启版税',
  'royalty.enable.lede': '把本模型收入的一部分分给它所依赖的电路。需要两笔交易：',
  'royalty.enable.step1': '创建你的分账合约。RoyaltySplitterFactory.create 会从网表记录 REF 列表和你选择的比例，你成为它的管理者。',
  'royalty.enable.step2': '把电路 NFT 转入分账合约。此后 CerebrOracle 会把创作者分成付给分账合约。',
  'royalty.enable.warn':
    '完成第 2 步后，链上电路的所有者变为分账合约。你作为管理者仍保有控制权：通过分账合约设置价格，并可随时用“收回电路”把 NFT 取回。预言机中已记在你地址下的收入仍归你所有。',
  'royalty.enable.bps': '上游分成（%，最多 {max}）',
  'royalty.enable.badBps': '请输入 0.01% 到 {max} 之间的比例。',
  'royalty.enable.preview': '分账合约每领取 1 USDT：{n} 个上游持有者各得 {each} USDT，你得 {rest} USDT。',
  'royalty.enable.noUpstream': '没有可分享的对象：本模型没有 REF 本 CPU 上的其他电路。',
  'royalty.enable.tooMany': '本模型 REF 了 {n} 个不同的电路，分账合约最多支持 {max} 个。',
  'royalty.enable.replaces': '之前的分账合约（{addr}）属于前任所有者。请创建你自己的分账合约，不要把电路转入他们的合约。',
  'royalty.enable.create': '第 1 步：创建分账合约',
  'royalty.enable.createTx': '为模型 #{id} 创建版税分账合约',
  'royalty.enable.notOwner': '只有该电路的所有者才能开启版税。目前尚未开启。',

  'royalty.step2.title': '第 2 步：把电路转入分账合约',
  'royalty.step2.body': '你的分账合约 {addr} 已创建，但尚未持有电路 #{id}，因此预言机仍直接向你付款。',
  'royalty.step2.btn': '把电路 #{id} 转入分账合约',
  'royalty.step2.tx': '把电路 #{id} 转入其版税分账合约',
  'royalty.step2.otherOwner': '分账合约未持有该电路。只有电路当前的所有者才能将其转入。',

  'royalty.back.title': '收回电路',
  'royalty.back.body': 'withdrawCircuit(to) 会把 NFT 退回你当前连接的钱包（普通转账，多签或智能账户也能接收）。新的版税随即停止，预言机重新直接向你付款。预言机已经记入分账合约的收入仍会按比例分配：之后调用“分配”照样会分出。',
  'royalty.back.btn': '收回电路 #{id}',
  'royalty.back.tx': '从分账合约收回电路 #{id}',

  'royalty.price.title': '通过分账合约设置价格',
  'royalty.price.note': '该电路由其版税分账合约持有，因此价格需通过分账合约设置（它会转发给 CerebrOracle.setPrice）。你作为管理者可以操作。',
  'royalty.price.tx': '通过分账合约把模型 #{id} 的价格设为 {price} USDT',

  'royalty.creatorSplitter': '版税分账合约（管理者：{who}）',
  'royalty.badge': '上游版税',
  'royalty.badgeTitle': '该模型会把部分收入分给它 REF 的电路。',
}
