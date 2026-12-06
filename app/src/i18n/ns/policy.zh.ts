import type { en } from './policy.en.ts'

/** Policy namespace, Simplified Chinese. Must define exactly the keys of policy.en.ts. */
export const zh: Record<keyof typeof en, string> = {
  'policy.title': '用大白话写策略',
  'policy.lede':
    '写下你的智能体钱包必须遵守的规则。Cerebr 会把它变成一个护栏电路，显示成本，然后由你流片。只用模板，不用大模型：同样的话永远得到同样的电路。',
  'policy.input': '你的策略',
  'policy.placeholder': '每天最多 5 USDT，只转给白名单',
  'policy.examples': '试试',
  'policy.clear': '清空',
  'policy.empty': '输入一条策略，或选一个示例。',
  'policy.noCpu': '切换到 X Layer 才能生成并流片策略。',

  'policy.read': 'Cerebr 的理解',
  'policy.err.title': 'Cerebr 暂时还读不懂这句话。',
  'policy.err.try': '试试这些写法：',

  'policy.bits.title': '三个护栏位',
  'policy.bits.lede': 'GuardedWallet 在每次支出时计算这三个位并询问电路。输出 y = 1 批准支出，y = 0 拦截支出。',
  'policy.bit.0': '收款地址在白名单上',
  'policy.bit.1': '金额不超过单笔上限',
  'policy.bit.2': '过去 24 小时已支出金额加上本笔不超过每日上限',
  'policy.bit.checked': '检查',
  'policy.bit.ignored': '忽略',

  'policy.circuit.title': '电路',
  'policy.circuit.refOnly': '0 个晶体管，仅 REF',
  'policy.circuit.nand': '需要 NAND',
  'policy.q.refs': 'REF 调用',
  'policy.q.refsV': '{n} × 电路 #{id}',
  'policy.q.burn': '消耗的晶体管',
  'policy.q.nand': 'NAND 门数（普通构建）',
  'policy.q.fee': '流片费',
  'policy.q.gas': 'Gas',
  'policy.q.total': '合计',
  'policy.q.loading': '正在读取此网络上的电路…',
  'policy.truth': '真值表',
  'policy.sim': '本地模拟',

  'policy.act.title': '使用它',
  'policy.act.existing': '已在链上，电路 #{id}。无需流片。',
  'policy.act.configured': '与此网络配置的护栏策略电路 #{id} 一致。无需流片。',
  'policy.act.open': '打开',
  'policy.act.tape': '流片这条策略',
  'policy.act.taping': '正在流片…',
  'policy.act.txLabel': '流片护栏策略',
  'policy.act.made': '已流片为电路 #{id}。',
  'policy.act.connect': '连接钱包后才能流片。',
  'policy.act.refNote': '仅含 REF 的电路不消耗晶体管，所以即使 NAND 供应已封顶也能流片。你只需支付流片费和 gas。',
  'policy.act.nandNote': '这条策略要组合的 AND 和 OR 电路不在此网络上，因此需要 NAND。晶体管供应已封顶：请先从持有者处购买 NAND。',
  'policy.act.guard': '用这条策略创建护栏钱包',
  'policy.act.guardNote': '打开钱包护栏页面，并预先填好策略电路和限额。',
  'policy.act.guardNoCircuit': '请先流片这条策略，否则护栏表单打开时不会带上策略电路。',
  'policy.act.allowlistNote': '创建钱包后，请在护栏页面把收款地址加入它的白名单。',

  'policy.weak.warn': '这条策略把白名单和其他检查用“或”组合：只要另一项检查通过，不在白名单中的地址也会收到付款。仅靠白名单不能保护这个钱包。',
  'policy.weak.confirm': '我已了解：在这条策略下，不在白名单中的地址也可能收到付款。',
  'policy.weak.needed': '勾选后才能流片这条策略或用它创建钱包。',

  'policy.draft.applied': '已根据你的大白话策略填写：“{text}”。创建钱包前请检查每一项。',
}
