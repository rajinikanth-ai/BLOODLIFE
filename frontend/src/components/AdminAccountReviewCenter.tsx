import { Fragment, useCallback, useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Clock, RefreshCw, ShieldAlert } from 'lucide-react'
import { getAdminReports, resolveAdminReport, type AbuseReport } from '../services/reports'
import {
  getAccountAuditHistory,
  getAdminAccountDetails,
  getAccountReviewQueue,
  getAccountReviewSummary,
  requestAccountInformation,
  reviewAccount,
  reviewAccountEmail,
  type AccountAuditEntry,
  type AccountReviewAction,
  type AccountReviewItem,
  type AccountReviewSummary,
  type AdminAccountDetails,
} from '../services/adminAccounts'

const actionLabels: Record<AccountReviewAction, string> = {
  approve: 'Approve after review',
  reject: 'Reject account',
  suspend: 'Suspend account',
  restore: 'Restore account',
  flag: 'Flag suspicious application',
  confirm_fraud: 'Confirm fraudulent request and suspend',
  confirm_violation: 'Confirm policy violation',
}

export default function AdminAccountReviewCenter() {
  const location = useLocation()
  const [accounts, setAccounts] = useState<AccountReviewItem[]>([])
  const [summary, setSummary] = useState<AccountReviewSummary | null>(null)
  const [audits, setAudits] = useState<Record<number, AccountAuditEntry[]>>({})
  const [reports, setReports] = useState<AbuseReport[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [selectedDetails, setSelectedDetails] = useState<AdminAccountDetails | null>(null)
  const [detailsBusy, setDetailsBusy] = useState(false)

  const refresh = useCallback(async () => {
    setBusy(true)
    setMessage('')
    try {
      const [nextSummary, nextAccounts, nextReports] = await Promise.all([
        getAccountReviewSummary(),
        getAccountReviewQueue(),
        getAdminReports(),
      ])
      setSummary(nextSummary)
      setAccounts(nextAccounts)
      setReports(nextReports)
    } catch (error) {
      console.error('Unable to load account review center:', error)
      setMessage('Unable to load account review data. Please retry.')
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const decide = async (account: AccountReviewItem, action: AccountReviewAction) => {
    const reason = window.prompt(`Required reason: ${actionLabels[action]}`)
    if (!reason?.trim()) return

    setBusy(true)
    setMessage('')
    try {
      await reviewAccount(account.id, action, reason.trim())
      setMessage(`${actionLabels[action]} recorded for ${account.full_name}. No email message was sent.`)
      await refresh()
      if (audits[account.id]) {
        const history = await getAccountAuditHistory(account.id)
        setAudits((current) => ({ ...current, [account.id]: history }))
      }
    } catch (error) {
      const detail =
        typeof error === 'object' && error !== null && 'response' in error
          ? (error as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setMessage(typeof detail === 'string' ? detail : 'The account review action failed.')
    } finally {
      setBusy(false)
    }
  }

  const reviewEmail = async (
    account: AccountReviewItem,
    action: 'review_pending' | 'reviewed' | 'verified_manually' | 'rejected',
  ) => {
    const evidenceNote = window.prompt(
      action === 'verified_manually'
        ? 'Record how mailbox ownership was independently confirmed.'
        : 'Record the email review evidence or reason.',
    )
    if (evidenceNote === null) return

    const method = action === 'reviewed' || action === 'verified_manually'
      ? window.prompt('Review method (for example, in-person confirmation):') || undefined
      : undefined

    setBusy(true)
    setMessage('')
    try {
      await reviewAccountEmail(account.id, action, evidenceNote, evidenceNote, method)
      setMessage(`Email review recorded for ${account.full_name}. No email was sent.`)
      await refresh()
    } catch (error) {
      const detail =
        typeof error === 'object' && error !== null && 'response' in error
          ? (error as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setMessage(typeof detail === 'string' ? detail : 'The email review action failed.')
    } finally {
      setBusy(false)
    }
  }

  const requestInformation = async (account: AccountReviewItem) => {
    const message = window.prompt(`What additional information is needed from ${account.full_name}?`)
    if (!message?.trim()) return

    setBusy(true)
    setMessage('')
    try {
      await requestAccountInformation(account.id, message.trim())
      setMessage(`Information request recorded for ${account.full_name}. No email was sent.`)
      await refresh()
    } catch (error) {
      const detail =
        typeof error === 'object' && error !== null && 'response' in error
          ? (error as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setMessage(typeof detail === 'string' ? detail : 'The information request failed.')
    } finally {
      setBusy(false)
    }
  }

  const resolveReport = async (report: AbuseReport, action: 'resolve' | 'dismiss') => {
    const resolution = window.prompt(`Required ${action} resolution reason:`)
    if (!resolution?.trim()) return
    setBusy(true)
    setMessage('')
    try {
      await resolveAdminReport(report.id, action, resolution.trim())
      setMessage(`Report #${report.id} marked ${action === 'resolve' ? 'resolved' : 'dismissed'} with an audit entry.`)
      await refresh()
    } catch {
      setMessage('The report action could not be completed.')
    } finally {
      setBusy(false)
    }
  }

  const toggleAudit = async (userId: number) => {
    if (audits[userId]) {
      setAudits((current) => {
        const next = { ...current }
        delete next[userId]
        return next
      })
      return
    }
    try {
      const history = await getAccountAuditHistory(userId)
      setAudits((current) => ({ ...current, [userId]: history }))
    } catch {
      setMessage('Unable to load audit history for this account.')
    }
  }

  const openAccountDetails = async (userId: number) => {
    setDetailsBusy(true)
    setSelectedDetails(null)
    setMessage('')
    try {
      setSelectedDetails(await getAdminAccountDetails(userId))
    } catch (error) {
      console.error('Unable to load full admin account details:', error)
      setMessage('Unable to load complete account details. Please retry.')
    } finally {
      setDetailsBusy(false)
    }
  }

  const detailSections: Array<[string, Array<Record<string, unknown>>]> = selectedDetails
    ? [
        ['Blood requests', selectedDetails.blood_requests],
        ['Donor responses', selectedDetails.responses],
        ['Donation history', selectedDetails.donation_history],
        ['Certificates', selectedDetails.certificates],
        ['Notification delivery', selectedDetails.notifications],
        ['Donation verification records', selectedDetails.verification_records],
        ['Account audit log', selectedDetails.account_audit],
      ]
    : []
  const formatDetailValue = (value: unknown) =>
    value === null || value === undefined || value === ''
      ? '—'
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value)

  const metrics = summary
    ? [
        ['Verified email accounts', summary.verified_accounts],
        ['Unverified accounts', summary.unverified_accounts],
        ['Under administrator review', summary.under_review],
        ['Disposable email registrations', summary.disposable_email_registrations],
        ['Repeated failed verifications', summary.repeated_failed_verification_attempts],
        ['Flagged donors', summary.flagged_donor_accounts],
        ['Flagged requesters', summary.flagged_requester_accounts],
        ['Confirmed fraudulent accounts', summary.confirmed_fraudulent_accounts],
        ['Suspended accounts', summary.suspended_accounts],
      ]
    : []
  const accountFilter = location.hash === '#admin-donors'
    ? 'donor'
    : location.hash === '#admin-requesters'
      ? 'requester'
      : location.hash === '#admin-restricted-donors'
        ? 'restricted-donor'
        : 'all'
  const visibleAccounts = accounts.filter((account) => {
    if (accountFilter === 'donor') return account.role === 'donor'
    if (accountFilter === 'requester') return account.role === 'requester'
    if (accountFilter === 'restricted-donor') {
      return account.role === 'donor' && (!account.is_active || account.review_status === 'SUSPENDED')
    }
    return true
  })
  const accountAnchor = accountFilter === 'donor'
    ? 'admin-donors'
    : accountFilter === 'requester'
      ? 'admin-requesters'
      : accountFilter === 'restricted-donor'
        ? 'admin-restricted-donors'
        : undefined

  return (
    <section id="admin-account-review" className="scroll-mt-24 rounded-2xl border border-violet-200 bg-white p-5 shadow-sm space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <ShieldAlert size={17} className="text-violet-700" />
            Donor & Requester Email and Fraud Review
          </h3>
          <p className="mt-1 text-[11px] text-slate-500">
            Risk indicators prompt review; they are not proof of fraud. Email verification confirms mailbox control only.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-[11px] font-semibold text-slate-700 disabled:opacity-50"
        >
          <RefreshCw size={13} className={busy ? 'animate-spin' : ''} />
          Refresh
        </button>
      </header>

      {summary && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {metrics.map(([label, count]) => (
            <div key={label} className="rounded-xl bg-slate-50 p-3">
              <p className="text-[10px] font-semibold text-slate-500">{label}</p>
              <p className="mt-1 text-xl font-extrabold text-slate-900">{count}</p>
            </div>
          ))}
        </div>
      )}

      {reports.length > 0 && (
        <div className="rounded-xl border border-red-200 p-3">
          <p className="text-xs font-bold text-red-800">Trust and Safety Reports</p>
          <div className="mt-2 space-y-2">
            {reports.map((report) => (
              <div key={report.id} className="flex flex-col gap-2 rounded-lg bg-slate-50 p-3 text-xs sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="font-bold text-slate-800">#{report.id} · {report.category} · {report.status}</p>
                  <p className="mt-1 text-slate-600">{report.description}</p>
                </div>
                {(report.status === 'OPEN' || report.status === 'UNDER_REVIEW') && (
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} onClick={() => void resolveReport(report, 'resolve')} className="rounded-md border border-emerald-200 px-2 py-1 text-emerald-700">Resolve</button>
                    <button type="button" disabled={busy} onClick={() => void resolveReport(report, 'dismiss')} className="rounded-md border border-slate-300 px-2 py-1 text-slate-700">Dismiss</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {summary?.suspicious_email_domains.length ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px]">
          <p className="font-bold text-amber-900">Suspicious email domains (signals only)</p>
          <p className="mt-1 break-words text-amber-800">{summary.suspicious_email_domains.join(', ')}</p>
        </div>
      ) : null}

      {message && (
        <p role="status" className="rounded-lg bg-slate-50 p-3 text-xs text-slate-700">{message}</p>
      )}

      <div id={accountAnchor} className="scroll-mt-24 overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full min-w-[900px] text-left text-[11px]">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-3 py-2.5">Account</th>
              <th className="px-3 py-2.5">Email</th>
              <th className="px-3 py-2.5">Verification / review</th>
              <th className="px-3 py-2.5">Risk indicators</th>
              <th className="px-3 py-2.5">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibleAccounts.map((account) => (
              <Fragment key={account.id}>
              <tr className="align-top">
                <td className="px-3 py-3">
                  <button
                    type="button"
                    onClick={() => void openAccountDetails(account.id)}
                    className="text-left font-bold text-slate-800 underline decoration-dotted underline-offset-2 hover:text-red-700"
                  >
                    {account.full_name}
                  </button>
                  <p className="capitalize text-slate-500">{account.role} · #{account.id}</p>
                  {!account.is_active && <p className="font-bold text-red-600">Inactive / suspended</p>}
                </td>
                <td className="px-3 py-3 text-slate-700">
                  <p>{account.email}</p>
                  <p className="mt-1 text-slate-500">Email: {account.email_verification_status || 'NOT_REVIEWED'}</p>
                  {account.email_review_method && <p className="text-slate-500">Method: {account.email_review_method}</p>}
                </td>
                <td className="px-3 py-3">
                  <p className={account.account_approval_status === 'APPROVED' ? 'text-emerald-700' : 'text-amber-700'}>
                    {account.account_approval_status || account.review_status}
                  </p>
                  <p className="text-slate-500">
                    Email admin approved: {account.email_admin_approved ? 'Yes' : 'No'}
                  </p>
                  {account.flagged_reason && <p className="mt-1 max-w-48 text-red-700">{account.flagged_reason}</p>}
                </td>
                <td className="px-3 py-3">
                  <p className="font-semibold">{account.risk_level} · {account.risk_score}/100</p>
                  {account.risk_signals.length > 0 ? (
                    <ul className="mt-1 space-y-0.5 text-slate-500">
                      {account.risk_signals.map((signal) => <li key={signal}>• {signal.replaceAll('_', ' ')}</li>)}
                    </ul>
                  ) : <p className="text-slate-400">No current flags</p>}
                  {account.verification_failed_attempts > 0 && (
                    <p className="mt-1 text-amber-700">{account.verification_failed_attempts} failed verification attempts</p>
                  )}
                </td>
                <td className="px-3 py-3">
                  <div className="flex max-w-64 flex-wrap gap-1.5">
                    <button disabled={busy} onClick={() => void decide(account, 'approve')} className="rounded-md border border-emerald-200 px-2 py-1 text-emerald-700 disabled:opacity-50">
                      <CheckCircle2 size={12} className="mr-1 inline" />Approve
                    </button>
                    <button disabled={busy} onClick={() => void reviewEmail(account, 'reviewed')} className="rounded-md border border-blue-200 px-2 py-1 text-blue-700 disabled:opacity-50">
                      Review email
                    </button>
                    <button disabled={busy} onClick={() => void reviewEmail(account, 'verified_manually')} className="rounded-md border border-emerald-200 px-2 py-1 text-emerald-700 disabled:opacity-50">
                      Confirm email
                    </button>
                    <button disabled={busy} onClick={() => void reviewEmail(account, 'rejected')} className="rounded-md border border-red-200 px-2 py-1 text-red-700 disabled:opacity-50">
                      Reject email
                    </button>
                    <button disabled={busy} onClick={() => void requestInformation(account)} className="rounded-md border border-amber-200 px-2 py-1 text-amber-800 disabled:opacity-50">
                      Request details
                    </button>
                    <button disabled={busy} onClick={() => void decide(account, 'reject')} className="rounded-md border border-red-200 px-2 py-1 text-red-700 disabled:opacity-50">
                      Reject
                    </button>
                    <button disabled={busy} onClick={() => void decide(account, 'flag')} className="rounded-md border border-amber-200 px-2 py-1 text-amber-800 disabled:opacity-50">Flag suspicious</button>
                    {account.is_active ? (
                      <>
                        <button disabled={busy} onClick={() => void decide(account, 'suspend')} className="rounded-md border border-amber-200 px-2 py-1 text-amber-800 disabled:opacity-50">Suspend</button>
                        <button disabled={busy} onClick={() => void decide(account, 'confirm_fraud')} className="rounded-md border border-red-300 px-2 py-1 text-red-700 disabled:opacity-50">Confirm fraud</button>
                        <button disabled={busy} onClick={() => void decide(account, 'confirm_violation')} className="rounded-md border border-amber-300 px-2 py-1 text-amber-800 disabled:opacity-50">Confirm violation</button>
                      </>
                    ) : (
                      <button disabled={busy} onClick={() => void decide(account, 'restore')} className="rounded-md border border-blue-200 px-2 py-1 text-blue-700 disabled:opacity-50">Restore</button>
                    )}
                    <button onClick={() => void toggleAudit(account.id)} className="rounded-md border px-2 py-1 text-slate-600">
                      {audits[account.id] ? 'Hide audit' : 'Audit history'}
                    </button>
                  </div>
                </td>
              </tr>
                {audits[account.id] && (
                  <tr><td colSpan={5} className="bg-slate-50 px-3 py-3">
                    <p className="mb-1 flex items-center gap-1 font-bold"><Clock size={12} />Administrative audit history</p>
                    {audits[account.id].length ? audits[account.id].map((entry) => (
                      <p key={entry.id} className="border-t border-slate-200 py-1 text-slate-600">
                        {new Date(entry.created_at).toLocaleString()} · {entry.action} · Admin #{entry.actor_user_id} · {entry.reason}
                      </p>
                    )) : <p className="text-slate-500">No recorded decisions.</p>}
                  </td></tr>
                )}
              </Fragment>
            ))}
            {!visibleAccounts.length && (
              <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">
                {busy ? 'Loading accounts…' : <><AlertTriangle size={14} className="mr-1 inline" />No donor or requester accounts found.</>}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      {(detailsBusy || selectedDetails) && (
        <section aria-live="polite" className="rounded-xl border border-blue-200 bg-blue-50/40 p-4">
          <div className="flex items-center justify-between gap-3">
            <h4 className="font-bold text-slate-900">
              {detailsBusy ? 'Loading account details…' : `Complete account details · ${String(selectedDetails?.account.full_name ?? '')}`}
            </h4>
            {selectedDetails && (
              <button type="button" onClick={() => setSelectedDetails(null)} className="rounded border px-2 py-1 text-xs text-slate-600">Close</button>
            )}
          </div>
          {selectedDetails && (
            <div className="mt-4 space-y-4">
              {[
                ['Personal profile and account status', selectedDetails.account],
                ['Donor profile and availability', selectedDetails.donor_profile],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-lg border border-slate-200 bg-white p-3">
                  <h5 className="mb-2 text-xs font-bold text-slate-700">{String(label)}</h5>
                  {value ? (
                    <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
                      {Object.entries(value as Record<string, unknown>).map(([key, item]) => (
                        <div key={key} className="min-w-0">
                          <dt className="text-[10px] font-semibold uppercase text-slate-400">{key.replaceAll('_', ' ')}</dt>
                          <dd className="break-words text-xs text-slate-700">{formatDetailValue(item)}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : <p className="text-xs text-slate-500">No donor profile is recorded.</p>}
                </div>
              ))}
              {detailSections.map(([title, rows]) => (
                <div key={title} className="rounded-lg border border-slate-200 bg-white p-3">
                  <h5 className="mb-2 text-xs font-bold text-slate-700">{title} ({rows.length})</h5>
                  {rows.length ? (
                    <div className="max-h-64 space-y-2 overflow-auto">
                      {rows.map((row, index) => (
                        <dl key={`${title}-${String(row.id ?? index)}`} className="grid gap-x-4 gap-y-1 border-t border-slate-100 pt-2 sm:grid-cols-2 lg:grid-cols-3">
                          {Object.entries(row).map(([key, value]) => (
                            <div key={key} className="min-w-0">
                              <dt className="text-[10px] font-semibold uppercase text-slate-400">{key.replaceAll('_', ' ')}</dt>
                              <dd className="break-words text-xs text-slate-700">{formatDetailValue(value)}</dd>
                            </div>
                          ))}
                        </dl>
                      ))}
                    </div>
                  ) : <p className="text-xs text-slate-500">No records.</p>}
                </div>
              ))}
              <p className="text-[10px] text-slate-500">Authentication secrets and private security credentials are not included in this view.</p>
            </div>
          )}
        </section>
      )}
    </section>
  )
}
