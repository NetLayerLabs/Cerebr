import { useState } from 'react'
import { useConnection } from 'wagmi'
import type { Address } from 'viem'
import { approveSteps, depositTx, exactUsdt, fmtUsdt, parseUsdt, readAllowance, withdrawCreditsTx } from '../../lib/oracle.ts'
import { useNet } from '../../hooks/useCpu.ts'
import { Row } from '../ui.tsx'
import { useI18n } from '../../i18n/index.tsx'
import { useUsdtWallet, useModelsTx } from './shared.tsx'

/**
 * Oracle credits: USDT balance, approve + deposit (two transactions when the allowance is short),
 * withdraw. Paid asks spend from these credits.
 */
export function CreditsPanel({ oracle, usdt }: { oracle: Address; usdt: Address }) {
  const { t } = useI18n()
  const { address } = useConnection()
  const { pc } = useNet()
  const w = useUsdtWallet(oracle)
  const { run: send, guard, busy } = useModelsTx()
  const [amount, setAmount] = useState('')
  const value = parseUsdt(amount)
  const bad = amount.trim() !== '' && (value === undefined || value === 0n)
  const disabled = busy || !address || !value

  async function deposit() {
    if (!value || !w.data || !address || !pc) return
    // Approve only when the allowance is short (resetting to 0 first where the token needs it).
    for (const step of approveSteps(usdt, oracle, await readAllowance(pc, usdt, address, oracle), value)) {
      const amt = (step.args as readonly [Address, bigint])[1]
      const ok = await send(t('models.credits.approveTx', { amount: exactUsdt(amt) }), step, { refresh: false })
      if (!ok) return
    }
    if (await send(t('models.credits.depositTx', { amount: exactUsdt(value) }), depositTx(oracle, value))) setAmount('')
  }

  async function withdraw() {
    if (!value) return
    if (await send(t('models.credits.withdrawTx', { amount: exactUsdt(value) }), withdrawCreditsTx(oracle, value))) setAmount('')
  }

  return (
    <div className="card">
      <div className="card-head">
        <h2>{t('models.credits.title')}</h2>
      </div>
      {!address ? (
        <p className="muted small">{t('models.connect')}</p>
      ) : (
        <>
          <dl className="quote">
            <Row k={t('models.credits.balance')} v={w.data ? `${fmtUsdt(w.data.balance)} ${w.data.symbol}` : '…'} />
            <Row k={t('models.credits.credits')} v={w.data ? `${fmtUsdt(w.data.credits)} USDT` : '…'} strong />
            <Row k={t('models.credits.allowance')} v={w.data ? `${fmtUsdt(w.data.allowance)} USDT` : '…'} />
          </dl>
          <form
            className="models-form"
            onSubmit={(e) => {
              e.preventDefault()
              void guard(deposit)
            }}
          >
            <label className="models-label">
              {t('models.credits.amount')}
              <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(',', '.'))} placeholder="1.00" spellCheck={false} />
            </label>
            {bad && <span className="tiny error">{t('models.badAmount')}</span>}
            <div className="models-actions">
              <button className="btn small" type="button" disabled={disabled || (w.data && value! > w.data.credits)} onClick={() => void guard(withdraw)}>
                {t('models.credits.withdraw')}
              </button>
              <button className="btn small primary" type="submit" disabled={disabled || (w.data && value! > w.data.balance)}>
                {w.data && value && w.data.allowance < value ? t('models.credits.approveDeposit') : t('models.credits.deposit')}
              </button>
            </div>
            <p className="tiny muted">{t('models.credits.note')}</p>
          </form>
        </>
      )}
    </div>
  )
}
