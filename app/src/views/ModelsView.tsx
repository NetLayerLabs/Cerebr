import { ModelList } from '../components/models/ModelList.tsx'
import { ModelPage } from '../components/models/ModelPage.tsx'
import { Bounties } from '../components/models/Bounties.tsx'
import { Earnings } from '../components/models/Earnings.tsx'
import { SubNav } from '../components/models/shared.tsx'
import { useI18n } from '../i18n/index.tsx'
import './models.css'

/**
 * Models tab (#models). Sub-pages through the hash arg: #models (model cards ranked by calls and
 * revenue), #models/<circuitId> (one model card: ask, credits, price, recent asks), #models/bounties
 * (model bounties, commit-reveal) and #models/earnings (creator dashboard). Contracts: CerebrOracle and
 * ModelBounty from useNet().contracts (oracle / bounty / usdt, each optional: a missing one shows a
 * "Not deployed on this network yet" card). Owned by the Models tab, with components/models/**,
 * lib/oracle.ts, lib/bounty.ts, views/models.css and i18n/ns/models.*.
 */
export function ModelsView({ arg }: { arg?: string }) {
  const { t, rich } = useI18n()
  const isId = !!arg && /^\d+$/.test(arg)
  const page = isId ? 'model' : arg === 'bounties' ? 'bounties' : arg === 'earnings' ? 'earnings' : 'list'
  return (
    <section className="models-wrap">
      <section className="hero">
        <h1>{rich(page === 'bounties' ? 'models.b.heroTitle' : page === 'earnings' ? 'models.earn.heroTitle' : 'models.title', { em: (c) => <span className="grad">{c}</span> })}</h1>
        <p className="muted">{t(page === 'bounties' ? 'models.b.heroLede' : page === 'earnings' ? 'models.earn.heroLede' : 'models.lede')}</p>
      </section>
      <SubNav on={page} />
      {page === 'model' ? <ModelPage id={arg!} /> : page === 'bounties' ? <Bounties /> : page === 'earnings' ? <Earnings /> : <ModelList />}
    </section>
  )
}
