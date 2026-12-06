import { useMemo, useState } from 'react'
import { useConnection } from 'wagmi'
import { useQuery } from '@tanstack/react-query'
import { useCircuits, useNet, type CircuitRow } from '../../hooks/useCpu.ts'
import { fmtUsdt, readModelStats, type ModelStats } from '../../lib/oracle.ts'
import { shortAddr } from '../../lib/format.ts'
import { Seg } from '../ui.tsx'
import { useI18n } from '../../i18n/index.tsx'
import { useCircuitText } from '../../i18n/circuits.ts'
import { mhref, sameAddr, useAccel } from './shared.tsx'
import { useRoyaltySplitters, useRt } from './RoyaltyPanel.tsx'

/** priceOf + stats for every circuit on the CPU (empty map when the oracle is not deployed). */
export function useModelStats() {
  const { chainId, pc } = useNet()
  const { oracle } = useAccel()
  const { circuits } = useCircuits()
  const ids = circuits?.map((c) => c.id)
  return useQuery({
    queryKey: ['cerebr', 'models', 'stats', chainId, oracle, ids?.join(',')],
    enabled: !!pc && !!oracle && !!ids?.length,
    refetchInterval: 20_000,
    queryFn: () => readModelStats(pc!, oracle!, ids!),
  })
}

type Sort = 'calls' | 'revenue' | 'newest' | 'gates'
type Filter = 'all' | 'priced' | 'free' | 'mine'

const cmp = (a: bigint, b: bigint) => (a === b ? 0 : a > b ? -1 : 1)

/** #models: every circuit as a model card, ranked by calls and revenue through CerebrOracle. */
export function ModelList() {
  const { circuits, isLoading } = useCircuits()
  const { oracle } = useAccel()
  const { address } = useConnection()
  const stats = useModelStats()
  const splitters = useRoyaltySplitters()
  const { t } = useI18n()
  const [sort, setSort] = useState<Sort>('calls')
  const [filter, setFilter] = useState<Filter>('all')

  const rows = useMemo(() => {
    const zero: ModelStats = { price: 0n, calls: 0n, revenue: 0n }
    const list = (circuits ?? []).map((c) => ({ c, s: stats.data?.get(c.id.toString()) ?? zero }))
    const kept = list.filter(({ c, s }) => {
      if (filter === 'mine') return sameAddr(c.owner, address)
      if (filter === 'priced') return s.price > 0n
      if (filter === 'free') return s.price === 0n
      return true
    })
    return kept.sort((a, b) => {
      if (sort === 'newest') return cmp(a.c.id, b.c.id)
      if (sort === 'gates') return b.c.gateCount - a.c.gateCount || cmp(a.c.id, b.c.id)
      const primary = sort === 'calls' ? cmp(a.s.calls, b.s.calls) || cmp(a.s.revenue, b.s.revenue) : cmp(a.s.revenue, b.s.revenue) || cmp(a.s.calls, b.s.calls)
      return primary || cmp(a.c.id, b.c.id)
    })
  }, [circuits, stats.data, sort, filter, address])

  return (
    <>
      {!oracle && <p className="models-banner small">{t('models.list.noOracle')}</p>}
      <div className="models-toolbar">
        <Seg
          small
          value={sort}
          onChange={setSort}
          options={[
            ['calls', t('models.sort.calls')],
            ['revenue', t('models.sort.revenue')],
            ['newest', t('models.sort.newest')],
            ['gates', t('models.sort.gates')],
          ]}
        />
        <Seg
          small
          value={filter}
          onChange={setFilter}
          options={[
            ['all', t('models.filter.all')],
            ['priced', t('models.filter.priced')],
            ['free', t('models.filter.free')],
            ['mine', t('models.filter.mine')],
          ]}
        />
      </div>
      {isLoading ? (
        <div className="models-grid">
          <div className="skeleton models-skel" />
          <div className="skeleton models-skel" />
          <div className="skeleton models-skel" />
        </div>
      ) : rows.length === 0 ? (
        <div className="empty">{filter === 'mine' && !address ? t('models.list.connect') : t('models.list.none')}</div>
      ) : (
        <div className="models-grid">
          {rows.map(({ c, s }, i) => (
            <ModelCard key={c.id.toString()} c={c} s={stats.data ? s : undefined} rank={sort === 'calls' || sort === 'revenue' ? i + 1 : undefined} mine={sameAddr(c.owner, address)} royalties={sameAddr(splitters.data?.get(c.id.toString()), c.owner)} />
          ))}
        </div>
      )}
    </>
  )
}

function ModelCard({ c, s, rank, mine, royalties }: { c: CircuitRow; s?: ModelStats; rank?: number; mine: boolean; royalties?: boolean }) {
  const { t } = useI18n()
  const rt = useRt()
  const ct = useCircuitText()
  const { oracle } = useAccel()
  return (
    <a className="models-card" href={mhref(c.id)}>
      <div className="models-card-top">
        {rank !== undefined && <span className="models-rank mono">{rank}</span>}
        <span className="mono muted">#{c.id.toString()}</span>
        <span className="models-card-name">{ct.name(c.label.name)}</span>
        {c.nState > 0 && <span className="badge latch-badge">{t('models.card.stateful')}</span>}
        {royalties && (
          <span className="badge" title={rt('royalty.badgeTitle')}>
            {rt('royalty.badge')}
          </span>
        )}
      </div>
      {c.label.description && <p className="models-card-desc small muted">{ct.description(c.label.description)}</p>}
      <dl className="models-kv">
        <div>
          <dt>{t('models.card.io')}</dt>
          <dd className="mono">
            {c.nIn} → {c.nOut}
          </dd>
        </div>
        <div>
          <dt>{t('models.card.gates')}</dt>
          <dd className="mono">{c.gateCount.toLocaleString('en-US')}</dd>
        </div>
        <div>
          <dt>{t('models.card.creator')}</dt>
          <dd className="mono">{mine ? <b className="you">{t('models.you')}</b> : shortAddr(c.owner)}</dd>
        </div>
        {oracle && (
          <>
            <div>
              <dt>{t('models.card.price')}</dt>
              <dd className="mono">{!s ? '…' : s.price === 0n ? t('models.free') : `${fmtUsdt(s.price)} USDT`}</dd>
            </div>
            <div>
              <dt>{t('models.card.calls')}</dt>
              <dd className="mono">{s ? s.calls.toLocaleString('en-US') : '…'}</dd>
            </div>
            <div>
              <dt>{t('models.card.revenue')}</dt>
              <dd className="mono">{s ? `${fmtUsdt(s.revenue)} USDT` : '…'}</dd>
            </div>
          </>
        )}
      </dl>
    </a>
  )
}
