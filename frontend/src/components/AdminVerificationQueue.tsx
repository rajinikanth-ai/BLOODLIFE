import { useState, useEffect } from 'react'
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  HelpCircle,
  AlertTriangle,
  Clock,
  RefreshCw,
  User,
  Building,
  History,
  X,
  Ban,
  Database,
  Droplets,
  Users,
  Award,
} from 'lucide-react'
import {
  getAdminDonationQueue,
  getAdminOverview,
  getAdminRequests,
  moderateAdminRequest,
  triggerAdminBackup,
  submitAdminDecision,
  getParticipationAuditTrail,
  revokeCertificateAdmin,
  type AdminDonationQueueItem,
  type AdminOverviewStats,
  type AdminRequestItem,
  type AuditLogEntry,
} from '../services/lifecycle'
import AdminAccountReviewCenter from './AdminAccountReviewCenter'

export default function AdminVerificationQueue() {
  const [items, setItems] = useState<AdminDonationQueueItem[]>([])
  const [overview, setOverview] = useState<AdminOverviewStats | null>(null)
  const [adminRequests, setAdminRequests] = useState<AdminRequestItem[]>([])
  const [loading, setLoading] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [selectedItem, setSelectedItem] = useState<AdminDonationQueueItem | null>(null)
  const [backupLoading, setBackupLoading] = useState(false)
  const [moderatingReqId, setModeratingReqId] = useState<number | null>(null)

  // Decision Modal State
  const [decisionType, setDecisionType] = useState<'APPROVE' | 'REJECT' | 'REQUEST_CLARIFICATION'>('APPROVE')
  const [adminNotes, setAdminNotes] = useState('')
  const [actionLoading, setActionLoading] = useState(false)

  // Audit Trail Modal State
  const [auditItem, setAuditItem] = useState<AdminDonationQueueItem | null>(null)
  const [auditTrail, setAuditTrail] = useState<AuditLogEntry[]>([])
  const [auditLoading, setAuditLoading] = useState(false)

  // Revocation Modal State
  const [revokingCertId, setRevokingCertId] = useState<number | null>(null)
  const [revocationReason, setRevocationReason] = useState('')

  const loadQueue = async () => {
    setLoading(true)
    setFeedback('')
    try {
      const [queueData, overviewData, reqsData] = await Promise.all([
        getAdminDonationQueue(),
        getAdminOverview(),
        getAdminRequests(),
      ])
      setItems(queueData)
      setOverview(overviewData)
      setAdminRequests(reqsData)
    } catch (err: unknown) {
      console.error('Failed to load admin console:', err)
      setItems([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadQueue()
  }, [])

  const handleBackup = async () => {
    setBackupLoading(true)
    setFeedback('')
    try {
      const res = await triggerAdminBackup()
      setFeedback(res.message || 'Database backup snapshot created.')
    } catch (err: unknown) {
      const detail =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setFeedback(typeof detail === 'string' ? detail : 'Database backup failed.')
    } finally {
      setBackupLoading(false)
    }
  }

  const handleModerateRequest = async (req: AdminRequestItem, action: 'cancel' | 'reopen') => {
    const reason = window.prompt(
      action === 'cancel'
        ? `Enter moderation reason for closing Request #${req.id} (${req.hospital_name}):`
        : `Enter reason for reopening Request #${req.id}:`,
      action === 'cancel' ? 'Inappropriate or duplicate request removed by moderator' : 'Reopened after review'
    )
    if (!reason || !reason.trim()) return

    setModeratingReqId(req.id)
    setFeedback('')
    try {
      const res = await moderateAdminRequest(req.id, action, reason.trim())
      setFeedback(res.message)
      void loadQueue()
    } catch (err: unknown) {
      const detail =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setFeedback(typeof detail === 'string' ? detail : 'Moderation action failed.')
    } finally {
      setModeratingReqId(null)
    }
  }

  const handleDecisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedItem) return
    if (!adminNotes.trim()) {
      setFeedback('An administrative note is required for all review actions.')
      return
    }

    setActionLoading(true)
    setFeedback('')
    try {
      const res = await submitAdminDecision(selectedItem.participation_id, {
        decision: decisionType,
        admin_notes: adminNotes.trim(),
      })

      setFeedback(
        decisionType === 'APPROVE'
          ? `Donation #${selectedItem.participation_id} APPROVED! Official E-Certificate generated (${res.certificate_number || 'Issued'}).`
          : decisionType === 'REJECT'
          ? `Donation #${selectedItem.participation_id} rejected.`
          : `Clarification requested for Donation #${selectedItem.participation_id}.`
      )

      setSelectedItem(null)
      setAdminNotes('')
      void loadQueue()
    } catch (err: unknown) {
      const detail =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setFeedback(typeof detail === 'string' ? detail : 'Failed to process decision.')
    } finally {
      setActionLoading(false)
    }
  }

  const handleOpenAudit = async (item: AdminDonationQueueItem) => {
    setAuditItem(item)
    setAuditLoading(true)
    try {
      const trail = await getParticipationAuditTrail(item.participation_id)
      setAuditTrail(trail)
    } catch (err) {
      console.error('Failed to load audit trail:', err)
      setAuditTrail([])
    } finally {
      setAuditLoading(false)
    }
  }

  const handleRevokeSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!revokingCertId) return
    if (!revocationReason.trim()) {
      setFeedback('A reason is required to revoke an issued certificate.')
      return
    }

    setActionLoading(true)
    setFeedback('')
    try {
      await revokeCertificateAdmin(revokingCertId, revocationReason.trim())
      setFeedback(`Certificate #${revokingCertId} has been REVOKED. Public verification will show REVOKED.`)
      setRevokingCertId(null)
      setRevocationReason('')
      void loadQueue()
    } catch (err: unknown) {
      const detail =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setFeedback(typeof detail === 'string' ? detail : 'Failed to revoke certificate.')
    } finally {
      setActionLoading(false)
    }
  }

  // Filter out pending approvals vs already processed
  const pendingItems = items.filter(
    (i) => i.status === 'REQUESTER_CONFIRMED' || i.status === 'CLARIFICATION_REQUIRED' || i.status === 'DONATION_REPORTED'
  )
  const historyItems = items.filter(
    (i) => i.status === 'COMPLETED' || i.status === 'ADMIN_REJECTED' || i.status === 'REQUESTER_REJECTED' || i.status === 'CERTIFICATE_REVOKED'
  )

  return (
    <section id="admin-verification-queue" className="scroll-mt-24 mt-8 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 space-y-6">
      {/* HEADER */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center border-b border-slate-100 pb-5">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-purple-50 text-purple-700">
            <ShieldCheck size={26} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-black text-slate-900 tracking-tight">
                Donation Verification Queue
              </h2>
              <span className="rounded-full bg-purple-100 px-2.5 py-0.5 text-xs font-bold text-purple-800">
                Admin Stage 2 Review
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Mandatory two-stage audit: compare donor reports with independent requester confirmations before approving official recognition certificates.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleBackup()}
            disabled={backupLoading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-purple-200 bg-purple-50 px-3.5 py-2 text-xs font-bold text-purple-700 hover:bg-purple-100 disabled:opacity-60"
          >
            <Database size={14} />
            {backupLoading ? 'Backing Up...' : 'Snapshot DB Backup'}
          </button>

          <button
            type="button"
            onClick={() => void loadQueue()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-xs"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh Admin Console
          </button>
        </div>
      </div>

      <AdminAccountReviewCenter />

      {/* ADMIN PLATFORM OVERVIEW METRICS */}
      <div id="admin-statistics" className="scroll-mt-24">
        {overview && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 text-xs">
          <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
            <div className="flex items-center justify-between text-slate-400">
              <span className="font-bold uppercase tracking-wider text-[10px]">Total Donors</span>
              <Users size={15} className="text-red-600" />
            </div>
            <p className="mt-1.5 text-2xl font-extrabold text-slate-900">{overview.total_donors}</p>
            <p className="text-[11px] text-emerald-700 font-semibold">{overview.available_donors} available</p>
          </div>

          <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
            <div className="flex items-center justify-between text-slate-400">
              <span className="font-bold uppercase tracking-wider text-[10px]">Blood Requests</span>
              <Droplets size={15} className="text-red-600" />
            </div>
            <p className="mt-1.5 text-2xl font-extrabold text-slate-900">{overview.total_requests}</p>
            <p className="text-[11px] text-slate-500">{overview.open_requests} open · {overview.matched_requests} matched</p>
          </div>

          <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
            <div className="flex items-center justify-between text-slate-400">
              <span className="font-bold uppercase tracking-wider text-[10px]">Accepted Responses</span>
              <CheckCircle2 size={15} className="text-blue-600" />
            </div>
            <p className="mt-1.5 text-2xl font-extrabold text-blue-700">{overview.accepted_participations}</p>
            <p className="text-[11px] text-slate-500">{overview.pending_participations} pending donor reply</p>
          </div>

          <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
            <div className="flex items-center justify-between text-slate-400">
              <span className="font-bold uppercase tracking-wider text-[10px]">Pending Reviews</span>
              <Clock size={15} className="text-amber-600" />
            </div>
            <p className="mt-1.5 text-2xl font-extrabold text-amber-700">{overview.pending_verifications}</p>
            <p className="text-[11px] text-slate-500">Awaiting approval</p>
          </div>

          <div className="col-span-2 sm:col-span-1 rounded-2xl border border-slate-100 bg-slate-50 p-4">
            <div className="flex items-center justify-between text-slate-400">
              <span className="font-bold uppercase tracking-wider text-[10px]">E-Certificates</span>
              <Award size={15} className="text-emerald-600" />
            </div>
            <p className="mt-1.5 text-2xl font-extrabold text-emerald-700">{overview.issued_certificates}</p>
            <p className="text-[11px] text-slate-500">{overview.revoked_certificates} revoked</p>
          </div>
        </div>
        )}
      </div>

      {/* REQUEST MODERATION TABLE */}
      <div id="admin-blood-requests" className="scroll-mt-24">
        {adminRequests.length > 0 ? (
        <div className="rounded-2xl border border-slate-200 overflow-hidden">
          <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Emergency Blood Requests Moderation ({adminRequests.length})
            </h3>
            <span className="text-[11px] text-slate-400">
              Close inappropriate/spam broadcasts or monitor active matches
            </span>
          </div>
          <div className="overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-white border-b border-slate-100 text-slate-500 sticky top-0">
                <tr>
                  <th className="px-4 py-2.5">Req #</th>
                  <th className="px-4 py-2.5">Group</th>
                  <th className="px-4 py-2.5">Hospital & City</th>
                  <th className="px-4 py-2.5">Requester</th>
                  <th className="px-4 py-2.5">Responses</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Moderation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {adminRequests.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-bold text-slate-800">#{r.id}</td>
                    <td className="px-4 py-2.5">
                      <span className="rounded bg-red-50 px-2 py-0.5 font-bold text-red-700">{r.blood_group}</span>
                      <p className="mt-1 max-w-36 text-[10px] text-slate-500">{r.component_types.join(', ')}</p>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="font-semibold text-slate-800">{r.hospital_name}</span>
                      <span className="text-slate-400"> · {r.city}</span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{r.requester_name}</td>
                    <td className="px-4 py-2.5 text-slate-600">
                      {r.accepted_count} accepted / {r.pending_count} pending
                      <p className="mt-1 text-[10px]">
                        {r.delivered_notification_count} delivered · {r.failed_notification_count} failed · {r.current_search_radius_km} km
                      </p>
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          r.status === 'fulfilled'
                            ? 'bg-emerald-100 text-emerald-800'
                            : r.status === 'matched'
                              ? 'bg-blue-100 text-blue-800'
                              : r.status === 'cancelled'
                                ? 'bg-slate-200 text-slate-600'
                                : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {r.status === 'open' || r.status === 'matched' ? (
                        <button
                          type="button"
                          disabled={moderatingReqId === r.id}
                          onClick={() => void handleModerateRequest(r, 'cancel')}
                          className="rounded-lg border border-red-200 px-2.5 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                        >
                          Remove / Close
                        </button>
                      ) : r.status === 'cancelled' ? (
                        <button
                          type="button"
                          disabled={moderatingReqId === r.id}
                          onClick={() => void handleModerateRequest(r, 'reopen')}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                        >
                          Reopen
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">Closed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        ) : !loading ? (
          <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-500">
            No blood requests are currently available for moderation.
          </p>
        ) : null}
      </div>

      {feedback && (
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs font-semibold text-slate-800">
          {feedback}
        </div>
      )}

      {/* PENDING QUEUE */}
      <div id="admin-pending-approvals" className="scroll-mt-24 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Clock size={16} className="text-amber-500" />
            Pending Administrative Review ({pendingItems.length})
          </h3>
          <span className="text-xs text-slate-400">
            Official E-Certificates are restricted until approved here
          </span>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400 border border-slate-100 rounded-2xl">
            Loading queue items...
          </div>
        ) : pendingItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
            No donations currently awaiting administrative review.
          </div>
        ) : (
          <div className="space-y-4">
            {pendingItems.map((item) => (
              <div
                key={item.participation_id}
                className={`rounded-2xl border p-5 transition text-xs space-y-4 ${
                  item.has_discrepancy
                    ? 'border-amber-300 bg-amber-50/40'
                    : item.status === 'REQUESTER_CONFIRMED'
                    ? 'border-emerald-200 bg-emerald-50/20'
                    : 'border-slate-200 bg-slate-50/50'
                }`}
              >
                {/* Top Row: IDs, Status, Discrepancy Banner */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/60 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-slate-900">
                      Donation #{item.participation_id}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="font-bold text-red-600">
                      Request #{item.request_id}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500 font-mono">
                      {item.hospital_name}, {item.hospital_location}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {item.has_discrepancy && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-800">
                        <AlertTriangle size={12} />
                        DISCREPANCY DETECTED
                      </span>
                    )}

                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                        item.status === 'REQUESTER_CONFIRMED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : item.status === 'CLARIFICATION_REQUIRED'
                          ? 'bg-orange-100 text-orange-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {item.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                </div>

                {/* Discrepancy Warning */}
                {item.has_discrepancy && (
                  <div className="rounded-xl border border-amber-300 bg-amber-100/60 p-3 text-xs font-semibold text-amber-900 flex items-start gap-2">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">Conflicting Information Flagged:</p>
                      <p>{item.discrepancy_details}</p>
                      <p className="text-[11px] font-normal text-amber-800 mt-1">
                        Admin must request clarification or document explicit &quot;DISCREPANCY_RESOLVED&quot; in administrative notes.
                      </p>
                    </div>
                  </div>
                )}

                {/* 2-Column Comparison: Donor Report vs Requester Confirmation */}
                <div className="grid gap-4 sm:grid-cols-2">
                  {/* Left: Donor Submission */}
                  <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
                    <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                      <User size={14} className="text-blue-600" />
                      <span className="font-extrabold text-slate-800">1. Donor Report</span>
                      {item.donor_blood_group && (
                        <span className="rounded bg-red-100 px-1.5 py-0.2 text-[10px] font-bold text-red-800">
                          {item.donor_blood_group}
                        </span>
                      )}
                    </div>

                    <div className="space-y-1 text-slate-600">
                      <p><strong>Donor Name:</strong> {item.donor_name} ({item.donor_email || 'No email'})</p>
                      <p><strong>Reported Date:</strong> {item.donor_reported_date || 'N/A'}</p>
                      <p><strong>Reported Units:</strong> {item.donor_reported_units} Unit(s)</p>
                      {item.donor_proof_reference && (
                        <p><strong>Proof / Slip Ref:</strong> <span className="font-mono">{item.donor_proof_reference}</span></p>
                      )}
                      {item.donor_notes && (
                        <p className="italic text-slate-500">&quot;{item.donor_notes}&quot;</p>
                      )}
                      <p className="text-[11px] text-slate-400 pt-1">
                        Submitted: {item.donation_reported_at ? new Date(item.donation_reported_at).toLocaleString() : 'N/A'}
                      </p>
                    </div>
                  </div>

                  {/* Right: Requester Independent Confirmation */}
                  <div className={`rounded-xl border p-4 space-y-2 ${
                    item.requester_confirmation_status === 'CONFIRMED'
                      ? 'border-emerald-200 bg-emerald-50/30'
                      : item.requester_confirmation_status === 'REJECTED'
                      ? 'border-red-200 bg-red-50/30'
                      : 'border-amber-200 bg-amber-50/20'
                  }`}>
                    <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                      <Building size={14} className="text-emerald-600" />
                      <span className="font-extrabold text-slate-800">2. Requester Confirmation</span>
                      <span className={`rounded px-1.5 py-0.2 text-[10px] font-bold uppercase ${
                        item.requester_confirmation_status === 'CONFIRMED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : item.requester_confirmation_status === 'REJECTED'
                          ? 'bg-red-100 text-red-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}>
                        {item.requester_confirmation_status || 'AWAITING CONFIRMATION'}
                      </span>
                    </div>

                    <div className="space-y-1 text-slate-600">
                      <p><strong>Requester:</strong> {item.requester_name} ({item.requester_email || 'No email'})</p>
                      <p><strong>Confirmed Date:</strong> {item.requester_confirmed_date || 'Pending'}</p>
                      <p><strong>Confirmed Units:</strong> {item.requester_confirmed_units ? `${item.requester_confirmed_units} Unit(s)` : 'Pending'}</p>
                      {item.requester_rejection_reason && (
                        <p className="text-red-700 font-bold"><strong>Rejection Reason:</strong> {item.requester_rejection_reason}</p>
                      )}
                      {item.requester_notes && (
                        <p className="italic text-slate-500">&quot;{item.requester_notes}&quot;</p>
                      )}
                      <p className="text-[11px] text-slate-400 pt-1">
                        Confirmed: {item.requester_confirmed_at ? new Date(item.requester_confirmed_at).toLocaleString() : 'Not yet confirmed'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Actions Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/60">
                  <button
                    type="button"
                    onClick={() => void handleOpenAudit(item)}
                    className="inline-flex items-center gap-1.5 text-slate-500 hover:text-slate-800 font-semibold"
                  >
                    <History size={14} />
                    View Audit Trail
                  </button>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedItem(item)
                        setDecisionType('REQUEST_CLARIFICATION')
                        setAdminNotes(item.has_discrepancy ? `Please clarify: ${item.discrepancy_details}` : '')
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-3.5 py-2 font-bold text-orange-800 hover:bg-orange-100"
                    >
                      <HelpCircle size={14} />
                      Request Clarification
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedItem(item)
                        setDecisionType('REJECT')
                        setAdminNotes('')
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 font-bold text-red-700 hover:bg-red-100"
                    >
                      <XCircle size={14} />
                      Reject Donation
                    </button>

                    <button
                      type="button"
                      disabled={item.requester_confirmation_status !== 'CONFIRMED'}
                      onClick={() => {
                        setSelectedItem(item)
                        setDecisionType('APPROVE')
                        setAdminNotes(item.has_discrepancy ? 'DISCREPANCY_RESOLVED: Both parties confirmed 1 unit donation.' : 'Both donor report and requester confirmation validated successfully.')
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-purple-700 px-4 py-2 font-bold text-white shadow-xs hover:bg-purple-800 disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <CheckCircle2 size={14} />
                      Approve & Issue Certificate
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* COMPLETED / VERIFIED LOGS */}
      <div id="admin-donation-records" className="scroll-mt-24">
        {historyItems.length > 0 ? (
        <div className="space-y-3 pt-6 border-t border-slate-100">
          <h3 id="admin-approved-certificates" className="scroll-mt-24 text-sm font-bold text-slate-900 flex items-center gap-2">
            <CheckCircle2 size={16} className="text-emerald-600" />
            Processed Donation Records ({historyItems.length})
          </h3>
          <span id="admin-rejected-certificates" className="sr-only">
            Rejected certificate and donation records
          </span>
          <span id="admin-certificate-verification" className="sr-only">
            Certificate status and revocation records
          </span>
          <span id="admin-activity-logs" className="sr-only">
            Donation audit logs
          </span>

          <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 overflow-hidden text-xs">
            {historyItems.map((item) => (
              <div key={item.participation_id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-slate-900">Donation #{item.participation_id}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-semibold text-slate-700">{item.donor_name}</span>
                    <span className="text-slate-400">·</span>
                    <span>Request #{item.request_id}</span>
                    {item.certificate_number && (
                      <span className="rounded bg-slate-100 font-mono px-2 py-0.5 text-[10px] text-slate-700">
                        {item.certificate_number}
                      </span>
                    )}
                  </div>
                  <p className="text-slate-500 mt-1">
                    Facility: {item.hospital_name} · Units: {item.requester_confirmed_units || item.donor_reported_units}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                    item.status === 'COMPLETED' || item.status === 'CERTIFICATE_ISSUED'
                      ? 'bg-emerald-100 text-emerald-800'
                      : item.status === 'CERTIFICATE_REVOKED'
                      ? 'bg-red-100 text-red-800'
                      : 'bg-slate-100 text-slate-700'
                  }`}>
                    {item.status.replace(/_/g, ' ')}
                  </span>

                  <button
                    type="button"
                    onClick={() => void handleOpenAudit(item)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-white"
                  >
                    Audit
                  </button>

                  {item.certificate_id && item.status !== 'CERTIFICATE_REVOKED' && (
                    <button
                      type="button"
                      onClick={() => setRevokingCertId(item.certificate_id || null)}
                      className="rounded-lg border border-red-200 px-2.5 py-1 text-[11px] font-bold text-red-600 hover:bg-red-50 inline-flex items-center gap-1"
                    >
                      <Ban size={12} />
                      Revoke
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
        ) : (
          <div className="space-y-2 border-t border-slate-100 pt-6">
            <p id="admin-approved-certificates" className="sr-only">Approved certificates</p>
            <p id="admin-rejected-certificates" className="sr-only">Rejected certificates</p>
            <p id="admin-certificate-verification" className="sr-only">Certificate verification records</p>
            <p id="admin-activity-logs" className="sr-only">Donation audit logs</p>
            <p className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs text-slate-500">
              No processed donation records are available.
            </p>
          </div>
        )}
      </div>

      {/* DECISION MODAL */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Administrative Decision · Donation #{selectedItem.participation_id}
                </h3>
                <p className="text-xs text-slate-500">
                  Donor: {selectedItem.donor_name} · Requester: {selectedItem.requester_name}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleDecisionSubmit} className="space-y-4 text-xs">
              <div>
                <label className="mb-1.5 block font-semibold text-slate-700">
                  Action Choice
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setDecisionType('APPROVE')}
                    className={`rounded-xl border p-2.5 font-bold transition text-center ${
                      decisionType === 'APPROVE'
                        ? 'border-purple-600 bg-purple-50 text-purple-800'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => setDecisionType('REQUEST_CLARIFICATION')}
                    className={`rounded-xl border p-2.5 font-bold transition text-center ${
                      decisionType === 'REQUEST_CLARIFICATION'
                        ? 'border-orange-500 bg-orange-50 text-orange-800'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Clarify
                  </button>
                  <button
                    type="button"
                    onClick={() => setDecisionType('REJECT')}
                    className={`rounded-xl border p-2.5 font-bold transition text-center ${
                      decisionType === 'REJECT'
                        ? 'border-red-600 bg-red-50 text-red-800'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Reject
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-700">
                  Administrative Audit Note *
                </label>
                <textarea
                  required
                  rows={3}
                  value={adminNotes}
                  onChange={(e) => setAdminNotes(e.target.value)}
                  placeholder="Record verification findings, discrepancy resolution, or clarification instructions..."
                  className="w-full rounded-xl border border-slate-200 p-2.5 outline-none focus:border-purple-600"
                />
              </div>

              {decisionType === 'APPROVE' && (
                <div className="rounded-xl bg-purple-50 p-3 text-purple-900 border border-purple-200 leading-relaxed">
                  Approving will update the request fulfillment count, permanently log the donation in the donor&apos;s history, start their 90-day medical deferral, and issue the official E-Certificate.
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedItem(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="rounded-xl bg-purple-700 px-5 py-2 font-bold text-white shadow-xs hover:bg-purple-800 disabled:opacity-60"
                >
                  {actionLoading ? 'Processing...' : 'Submit Decision'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* AUDIT TRAIL MODAL */}
      {auditItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <History size={18} className="text-purple-600" />
                  Audit Trail · Donation #{auditItem.participation_id}
                </h3>
                <p className="text-xs text-slate-500">
                  Immutable chronological log of all lifecycle events
                </p>
              </div>

              <button
                type="button"
                onClick={() => setAuditItem(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            {auditLoading ? (
              <p className="p-6 text-center text-xs text-slate-400">Loading audit events...</p>
            ) : auditTrail.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-400">No audit events recorded yet.</p>
            ) : (
              <div className="space-y-3">
                {auditTrail.map((log) => (
                  <div key={log.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-slate-800 uppercase tracking-wide">
                        {log.action.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {new Date(log.created_at).toLocaleString()}
                      </span>
                    </div>

                    <p className="text-slate-600">
                      <strong>Actor:</strong> {log.performed_by_name} ({log.performed_by_role})
                    </p>

                    <p className="text-slate-600">
                      <strong>Transition:</strong> {log.previous_status || 'INITIAL'} &rarr; <span className="font-bold text-purple-700">{log.updated_status}</span>
                    </p>

                    {log.reason_or_notes && (
                      <p className="italic text-slate-500 pt-0.5">
                        &quot;{log.reason_or_notes}&quot;
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* REVOCATION MODAL */}
      {revokingCertId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-red-50 text-red-600">
                  <Ban size={20} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Revoke Certificate #{revokingCertId}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Administrative Revocation
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setRevokingCertId(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleRevokeSubmit} className="space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Revoking an issued certificate permanently marks it as <strong>REVOKED</strong>. The public verification page will visibly indicate revocation and the PDF can no longer be downloaded.
              </p>

              <div>
                <label className="mb-1 block font-semibold text-slate-700">
                  Revocation Reason *
                </label>
                <textarea
                  required
                  rows={3}
                  value={revocationReason}
                  onChange={(e) => setRevocationReason(e.target.value)}
                  placeholder="State the audit or clinical reason for revoking this certificate..."
                  className="w-full rounded-xl border border-slate-200 p-2.5 outline-none focus:border-red-500"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setRevokingCertId(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="rounded-xl bg-red-600 px-5 py-2 font-bold text-white shadow-xs hover:bg-red-700 disabled:opacity-60"
                >
                  {actionLoading ? 'Revoking...' : 'Confirm Revocation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  )
}
