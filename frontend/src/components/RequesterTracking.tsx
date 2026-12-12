import { useState, useEffect, useCallback } from 'react'
import {
  Droplets,
  CheckCircle2,
  Clock,
  UserCheck,
  AlertTriangle,
  FileCheck,
  RefreshCw,
  X,
  ShieldCheck,
  Phone,
  Mail,
  MapPin,
  Lock,
  Ban,
} from 'lucide-react'
import {
  escalateRequestSearchRadius,
  updateBloodRequestStatus,
  type BloodRequest,
} from '../services/dashboard'
import { createAbuseReport } from '../services/reports'
import {
  getRequestParticipations,
  requesterConfirmDonation,
  type DonationParticipation,
} from '../services/lifecycle'

interface RequesterTrackingProps {
  requests: BloodRequest[]
  onRefreshRequests: () => void
}

export default function RequesterTracking({
  requests,
  onRefreshRequests,
}: RequesterTrackingProps) {
  const [selectedRequestId, setSelectedRequestId] = useState<number | null>(
    requests.length > 0 ? requests[0].id : null
  )
  const [participations, setParticipations] = useState<DonationParticipation[]>([])
  const [loading, setLoading] = useState(false)
  const [actionLoading, setActionLoading] = useState(false)
  const [feedback, setFeedback] = useState('')

  // Confirmation Modal State
  const [verificationModalPart, setVerificationModalPart] = useState<DonationParticipation | null>(null)
  const [confirmationMode, setConfirmationMode] = useState<'CONFIRM' | 'REJECT'>('CONFIRM')
  const [confirmedDate, setConfirmedDate] = useState('')
  const [confirmedUnits, setConfirmedUnits] = useState(1)
  const [rejectionReason, setRejectionReason] = useState('')
  const [verificationNotes, setVerificationNotes] = useState('')

  useEffect(() => {
    if (requests.length > 0 && selectedRequestId === null) {
      setSelectedRequestId(requests[0].id)
    }
  }, [requests, selectedRequestId])

  const loadParticipations = useCallback(async (reqId: number) => {
    setLoading(true)
    setFeedback('')
    try {
      const data = await getRequestParticipations(reqId)
      setParticipations(data)
    } catch (err) {
      console.error('Failed to load participations:', err)
      setParticipations([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (selectedRequestId !== null) {
      void loadParticipations(selectedRequestId)
    }
  }, [selectedRequestId, loadParticipations])

  useEffect(() => {
    if (selectedRequestId === null) return
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadParticipations(selectedRequestId)
        onRefreshRequests()
      }
    }, 30_000)
    return () => window.clearInterval(intervalId)
  }, [selectedRequestId, loadParticipations, onRefreshRequests])

  const handleConfirmSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!verificationModalPart) return

    if (confirmationMode === 'REJECT' && !rejectionReason.trim()) {
      setFeedback('A reason is required when rejecting a reported donation.')
      return
    }

    setActionLoading(true)
    setFeedback('')

    try {
      await requesterConfirmDonation(verificationModalPart.id, {
        confirmation: confirmationMode,
        confirmed_date: confirmedDate || verificationModalPart.donation_date || undefined,
        confirmed_units: confirmedUnits,
        rejection_reason: confirmationMode === 'REJECT' ? rejectionReason.trim() : undefined,
        notes: verificationNotes.trim() || undefined,
      })

      setFeedback(
        confirmationMode === 'CONFIRM'
          ? 'Donation confirmed! It has been submitted to the Admin Verification Queue for final certificate approval.'
          : 'Donation report marked as rejected. Administration and donor have been notified.'
      )

      setVerificationModalPart(null)
      setVerificationNotes('')
      setRejectionReason('')
      onRefreshRequests()
      if (selectedRequestId) {
        void loadParticipations(selectedRequestId)
      }
    } catch (err: unknown) {
      const message =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setFeedback(typeof message === 'string' ? message : 'Confirmation submission failed.')
    } finally {
      setActionLoading(false)
    }
  }

  const handleRadiusEscalation = async (request: BloodRequest) => {
    const nextRadius = (request.current_search_radius_km ?? 25) < 50 ? 50 : 100
    setActionLoading(true)
    setFeedback('')
    try {
      const result = await escalateRequestSearchRadius(request.id, nextRadius)
      setFeedback(
        `Search expanded to ${result.current_search_radius_km} km. ${result.eligible_donor_count} eligible donor(s) identified; ${result.delivered_notification_count} in-app notification(s) delivered.`,
      )
      onRefreshRequests()
      void loadParticipations(request.id)
    } catch (error: unknown) {
      const message =
        typeof error === 'object' && error !== null && 'response' in error
          ? (error as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setFeedback(typeof message === 'string' ? message : 'Unable to expand the donor search radius.')
    } finally {
      setActionLoading(false)
    }
  }

  const activeRequest = requests.find((r) => r.id === selectedRequestId)

  const handleCancelRequest = async (reqId: number) => {
    if (!window.confirm(`Cancel blood request #${reqId}? Pending donor invitations will be closed.`)) {
      return
    }
    const cancellationReason = window.prompt('Required reason for cancellation:')
    if (!cancellationReason?.trim()) {
      setFeedback('A cancellation reason is required.')
      return
    }
    setActionLoading(true)
    setFeedback('')
    try {
      await updateBloodRequestStatus(reqId, 'cancelled', cancellationReason.trim())
      setFeedback(`Blood request #${reqId} has been cancelled.`)
      onRefreshRequests()
      void loadParticipations(reqId)
    } catch (err: unknown) {
      const msg =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setFeedback(typeof msg === 'string' ? msg : 'Unable to cancel request.')
    } finally {
      setActionLoading(false)
    }
  }

  const handleReportRequest = async (requestId: number) => {
    const description = window.prompt('Describe the safety or fraud concern (at least 10 characters):')
    if (!description?.trim()) return
    setActionLoading(true)
    setFeedback('')
    try {
      await createAbuseReport({
        category: 'request',
        description: description.trim(),
        request_id: requestId,
      })
      setFeedback('Your report was submitted for administrator review.')
    } catch (err: unknown) {
      const message = typeof err === 'object' && err !== null && 'response' in err
        ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
        : undefined
      setFeedback(typeof message === 'string' ? message : 'Unable to submit the report.')
    } finally {
      setActionLoading(false)
    }
  }

  const pendingVerificationParts = participations.filter(
    (p) =>
      p.status === 'DONATION_REPORTED' ||
      p.status === 'VERIFICATION_PENDING' ||
      p.status === 'CLARIFICATION_REQUIRED'
  )
  const confirmedByMeParts = participations.filter(
    (p) => p.status === 'REQUESTER_CONFIRMED'
  )
  const acceptedParts = participations.filter((p) => p.status === 'ACCEPTED')

  return (
    <section id="my-requests" className="scroll-mt-24 mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <div className="rounded-xl bg-red-50 p-2 text-red-600">
              <Droplets size={24} />
            </div>
            <h2 className="text-2xl font-bold text-slate-900">
              Blood Request Fulfillment & Donor Tracking
            </h2>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Monitor donor responses, review reported donations, and track required vs. fulfilled units. Updates automatically every 30 seconds while this page is visible.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            onRefreshRequests()
            if (selectedRequestId) void loadParticipations(selectedRequestId)
          }}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-sm"
        >
          <RefreshCw size={14} />
          Refresh Tracking
        </button>
      </div>

      {feedback && (
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-semibold text-slate-800">
          {feedback}
        </div>
      )}

      {/* Select Blood Request */}
      {requests.length > 0 ? (
        <div className="mt-6 space-y-6">
          <div className="flex flex-wrap gap-2">
            {requests.map((r) => {
              const fulfilled = (r as any).units_fulfilled || 0
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedRequestId(r.id)}
                  className={`rounded-xl px-4 py-2.5 text-xs font-bold transition text-left ${selectedRequestId === r.id
                    ? 'bg-red-600 text-white shadow-md shadow-red-200'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold">{r.blood_group}</span>
                    <span>#{r.id}</span>
                    <span
                      className={`rounded px-1.5 py-0.2 text-[10px] uppercase ${selectedRequestId === r.id
                        ? 'bg-red-700 text-white'
                        : 'bg-slate-100 text-slate-600'
                        }`}
                    >
                      {fulfilled}/{r.units_required} units
                    </span>
                  </div>
                </button>
              )
            })}
          </div>

          {/* Active Request Overview Card */}
          {activeRequest && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="text-xs font-bold text-red-600">
                    Request #{activeRequest.id} · {activeRequest.urgency.toUpperCase()} PRIORITY
                  </span>
                  <h3 className="text-lg font-bold text-slate-900">
                    {activeRequest.hospital_name} · {activeRequest.city}
                  </h3>
                </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-bold uppercase ${activeRequest.status === 'fulfilled'
                        ? 'bg-emerald-100 text-emerald-800'
                        : activeRequest.status === 'matched'
                          ? 'bg-blue-100 text-blue-800'
                          : activeRequest.status === 'cancelled'
                            ? 'bg-slate-200 text-slate-600'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                    >
                      Status: {activeRequest.status}
                    </span>
                    <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600">
                      Search radius: {activeRequest.current_search_radius_km ?? 25} km
                    </span>
                    {activeRequest.status === 'open' && participations.length === 0 && (
                      <p className="w-full rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                        No eligible donor response is currently available. BloodLife does not guarantee fulfillment. Contact the hospital/blood bank directly and refresh later.
                      </p>
                    )}
                    {(activeRequest.component_types?.length ?? 0) > 0 && (
                      <p className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                        Requested component(s): {(activeRequest.component_types ?? []).join(', ')}. Donor discovery is a preliminary screen only. The treating doctor or blood bank must confirm the required component and transfusion compatibility.
                      </p>
                    )}
                    {(activeRequest.status === 'open' || activeRequest.status === 'matched') && (
                      <>
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={() => void handleReportRequest(activeRequest.id)}
                        className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-white px-3 py-1 text-xs font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-50"
                      >
                        <AlertTriangle size={12} />
                        Report Request
                      </button>
                      {(activeRequest.current_search_radius_km ?? 25) < 100 && (
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => void handleRadiusEscalation(activeRequest)}
                          className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-white px-3 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                        >
                          Expand to {(activeRequest.current_search_radius_km ?? 25) < 50 ? 50 : 100} km
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={() => void handleCancelRequest(activeRequest.id)}
                        className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-white px-3 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Ban size={12} />
                        Cancel Request
                      </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Lifecycle Milestone Bar */}
                {(() => {
                  const hasNotified = participations.length > 0
                  const hasAccepted = participations.some((p) => p.contact_exchange_unlocked || p.status === 'ACCEPTED' || p.status === 'DONATION_REPORTED' || p.status === 'REQUESTER_CONFIRMED' || p.status === 'COMPLETED')
                  const hasReportedOrCompleted = participations.some((p) => p.status === 'DONATION_REPORTED' || p.status === 'REQUESTER_CONFIRMED' || p.status === 'COMPLETED')
                  const milestones = [
                    { label: 'Request Submitted', done: true },
                    { label: 'Published & Active', done: activeRequest.status !== 'cancelled' },
                    { label: `Donors Notified (${participations.length})`, done: hasNotified },
                    { label: 'Donor Accepted', done: hasAccepted },
                    { label: 'Contacts Unlocked', done: hasAccepted },
                    { label: 'Donation Coordination', done: hasAccepted || hasReportedOrCompleted },
                  ]
                  return (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-1">
                      {milestones.map((m, idx) => (
                        <div
                          key={m.label}
                          className={`rounded-xl border px-2.5 py-2 text-[11px] font-semibold flex items-center gap-1.5 ${
                            m.done
                              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                              : 'border-slate-200 bg-white text-slate-400'
                          }`}
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold ${
                              m.done ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-500'
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <span className="truncate">{m.label}</span>
                        </div>
                      ))}
                    </div>
                  )
                })()}

              {/* Progress Bar: Units Fulfilled */}
              <div>
                {(() => {
                  const fulfilled = (activeRequest as any).units_fulfilled || 0
                  const required = activeRequest.units_required || 1
                  const pct = Math.min(100, Math.round((fulfilled / required) * 100))
                  return (
                    <div>
                      <div className="flex justify-between text-xs font-semibold text-slate-700 mb-1.5">
                        <span>Fulfillment Progress</span>
                        <span>
                          {fulfilled} of {required} Unit(s) Verified ({pct}%)
                        </span>
                      </div>
                      <div className="h-3 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${fulfilled >= required ? 'bg-emerald-600' : 'bg-red-600'
                            }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  )
                })()}
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 pt-2 text-xs border-t border-slate-200/60">
                <div>
                  <span className="text-slate-400">Total Matching Donors:</span>
                  <p className="font-bold text-slate-800">{participations.length}</p>
                </div>
                <div>
                  <span className="text-slate-400">Donors Accepted:</span>
                  <p className="font-bold text-indigo-700">{acceptedParts.length}</p>
                </div>
                <div>
                  <span className="text-slate-400">Awaiting Your Confirmation:</span>
                  <p className="font-bold text-amber-600">{pendingVerificationParts.length}</p>
                </div>
                <div>
                  <span className="text-slate-400">Confirmed (Awaiting Admin):</span>
                  <p className="font-bold text-blue-600">{confirmedByMeParts.length}</p>
                </div>
              </div>
            </div>
          )}

          {/* Section: Pending Verification Review Box */}
          {pendingVerificationParts.length > 0 && (
            <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/50 p-5 space-y-4">
              <div className="flex items-center gap-2">
                <AlertTriangle className="text-amber-600" size={20} />
                <h4 className="text-sm font-bold text-amber-900">
                  Stage 1: Mandatory Requester Confirmation ({pendingVerificationParts.length})
                </h4>
              </div>
              <p className="text-xs text-amber-800">
                Voluntary donor(s) have submitted reports of their blood donation. Please verify details with your hospital blood bank coordinator and confirm or reject that the donation occurred.
              </p>

              <div className="space-y-3">
                {pendingVerificationParts.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-amber-200 bg-white p-4 sm:flex-row sm:items-center text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2 font-bold text-slate-900">
                        <UserCheck size={16} className="text-emerald-600" />
                        <span>Donor: {p.donor_name || `Donor #${p.donor_id}`}</span>
                        <span className="rounded bg-red-100 px-2 py-0.5 text-[10px] text-red-800">
                          {p.donor_blood_group || activeRequest?.blood_group}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-600">
                        <strong>Donation Date:</strong> {p.donation_date} · <strong>Units:</strong> {p.units_donated}
                      </p>
                      <p className="text-slate-600">
                        <strong>Facility:</strong> {p.hospital_name}, {p.hospital_location}
                      </p>
                      {p.proof_reference && (
                        <p className="text-slate-700 font-mono mt-0.5">
                          <strong>Slip/Token Ref:</strong> {p.proof_reference}
                        </p>
                      )}
                      {p.donor_notes && (
                        <p className="mt-0.5 text-slate-500 italic">
                          &quot;{p.donor_notes}&quot;
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setVerificationModalPart(p)
                        setConfirmationMode('CONFIRM')
                        setConfirmedDate(p.donation_date || '')
                        setConfirmedUnits(p.units_donated || 1)
                        setRejectionReason('')
                        setVerificationNotes('')
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 font-bold text-white shadow-xs hover:bg-emerald-700 shrink-0"
                    >
                      <FileCheck size={15} />
                      Review & Confirm
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Donors Who Accepted / Donated */}
          <div>
            <h4 className="text-sm font-bold text-slate-900 mb-3">
              Donor Engagement & Status Log ({participations.length})
            </h4>

            {loading ? (
              <div className="p-8 text-center text-xs text-slate-400">
                Loading donor responses...
              </div>
            ) : participations.length > 0 ? (
              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white overflow-hidden text-xs">
                {participations.map((p) => (
                  <div
                    key={p.id}
                    className="p-4 space-y-3 hover:bg-slate-50/70"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900">
                            {p.donor_name || `Matched Donor #${p.donor_id}`}
                          </span>
                          <span className="rounded bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700">
                            {p.donor_blood_group || activeRequest?.blood_group}
                          </span>
                          {p.contact_exchange_unlocked ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              <ShieldCheck size={11} />
                              Contact Details Unlocked
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                              <Lock size={11} />
                              Contact locked until donor accepts
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-slate-500">
                          {p.accepted_at
                            ? `Accepted on: ${new Date(p.accepted_at).toLocaleString()}`
                            : p.declined_at
                              ? `Declined on: ${new Date(p.declined_at).toLocaleString()}`
                              : `Notified on: ${new Date(p.created_at).toLocaleString()} · Awaiting donor response`}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                            p.status === 'COMPLETED' || p.status === 'CERTIFICATE_ISSUED'
                              ? 'bg-emerald-50 text-emerald-800'
                              : p.status === 'DONATION_REPORTED' || p.status === 'VERIFICATION_PENDING'
                                ? 'bg-amber-50 text-amber-800'
                                : p.status === 'REQUESTER_CONFIRMED'
                                  ? 'bg-indigo-50 text-indigo-800'
                                  : p.status === 'ACCEPTED'
                                    ? 'bg-blue-50 text-blue-800'
                                    : p.status === 'DECLINED' || p.status === 'CANCELLED'
                                      ? 'bg-slate-100 text-slate-500'
                                      : 'bg-slate-50 text-slate-600'
                          }`}
                        >
                          {(p.status === 'COMPLETED' || p.status === 'CERTIFICATE_ISSUED') && <CheckCircle2 size={12} />}
                          {(p.status === 'DONATION_REPORTED' || p.status === 'VERIFICATION_PENDING') && <Clock size={12} />}
                          {p.status}
                        </span>
                      </div>
                    </div>

                    {/* Authorized Contact Exchange Card after Donor Accepts */}
                    {p.contact_exchange_unlocked && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 grid gap-2 sm:grid-cols-3 text-[11px]">
                        <div>
                          <span className="text-slate-400 font-semibold block">Donor Phone</span>
                          {p.donor_phone ? (
                            <a
                              href={`tel:${p.donor_phone}`}
                              className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline mt-0.5"
                            >
                              <Phone size={12} />
                              {p.donor_phone}
                            </a>
                          ) : (
                            <span className="text-slate-500">Not supplied</span>
                          )}
                        </div>
                        <div>
                          <span className="text-slate-400 font-semibold block">Donor Email</span>
                          {p.donor_email ? (
                            <a
                              href={`mailto:${p.donor_email}`}
                              className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline mt-0.5 break-all"
                            >
                              <Mail size={12} />
                              {p.donor_email}
                            </a>
                          ) : (
                            <span className="text-slate-500">Not supplied</span>
                          )}
                        </div>
                        <div>
                          <span className="text-slate-400 font-semibold block">Location & Availability</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-700 mt-0.5">
                            <MapPin size={12} className="text-red-500" />
                            {p.donor_locality ? `${p.donor_locality}, ` : ''}{p.donor_city || activeRequest?.city}
                            {p.donor_is_available !== null && p.donor_is_available !== undefined
                              ? ` · ${p.donor_is_available ? 'Available' : 'Busy'}`
                              : ''}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
                No matching donor records for this request.
              </p>
            )}
          </div>
        </div>
      ) : (
        <p className="mt-4 rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
          No blood requests created yet. Submit a request above to track matching donors.
        </p>
      )}

      {/* Mandatory Requester Confirmation Modal (Stage 1) */}
      {verificationModalPart && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-red-50 p-2 text-red-600">
                  <ShieldCheck size={24} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Requester Donation Confirmation (Stage 1)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Request #{verificationModalPart.request_id} · Independent Requester Verification
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setVerificationModalPart(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            {/* Donor Reported Summary Box */}
            <div className="rounded-2xl border border-slate-200/80 bg-slate-50 p-4 space-y-1.5 text-xs text-slate-700">
              <p>
                <strong>Donor:</strong> {verificationModalPart.donor_name || `Donor #${verificationModalPart.donor_id}`} ({verificationModalPart.donor_blood_group || activeRequest?.blood_group})
              </p>
              <p>
                <strong>Facility:</strong> {verificationModalPart.hospital_name}, {verificationModalPart.hospital_location}
              </p>
              <p>
                <strong>Reported Donation Date:</strong> {verificationModalPart.donation_date}
              </p>
              <p>
                <strong>Reported Units:</strong> {verificationModalPart.units_donated} Unit(s)
              </p>
              {verificationModalPart.proof_reference && (
                <p>
                  <strong>Slip / Reference:</strong> <span className="font-mono">{verificationModalPart.proof_reference}</span>
                </p>
              )}
              {verificationModalPart.donor_notes && (
                <p className="italic text-slate-500">
                  &quot;{verificationModalPart.donor_notes}&quot;
                </p>
              )}
            </div>

            {/* Confirmation Question Form */}
            <form onSubmit={handleConfirmSubmit} className="space-y-4 text-xs">
              <div>
                <label className="mb-2 block font-bold text-slate-900">
                  Confirmation Question: Did this voluntary donor complete this donation for your request?
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmationMode('CONFIRM')}
                    className={`rounded-xl border p-3 font-bold transition text-left space-y-1 ${
                      confirmationMode === 'CONFIRM'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-900 shadow-xs'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs">
                      <CheckCircle2 size={15} className="text-emerald-600" />
                      <span>A. Confirm Donation</span>
                    </div>
                    <p className="text-[10px] font-normal text-emerald-800 leading-snug">
                      &quot;I confirm that this donor donated blood for my request on the mentioned date.&quot;
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmationMode('REJECT')}
                    className={`rounded-xl border p-3 font-bold transition text-left space-y-1 ${
                      confirmationMode === 'REJECT'
                        ? 'border-red-600 bg-red-50 text-red-900 shadow-xs'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs">
                      <AlertTriangle size={15} className="text-red-600" />
                      <span>B. Reject Donation</span>
                    </div>
                    <p className="text-[10px] font-normal text-red-800 leading-snug">
                      &quot;I do not confirm that this donation occurred or the submitted information is incorrect.&quot;
                    </p>
                  </button>
                </div>
              </div>

              {confirmationMode === 'CONFIRM' ? (
                <div className="space-y-3 rounded-2xl border border-emerald-100 bg-emerald-50/40 p-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-semibold text-slate-700">
                        Confirmed Donation Date *
                      </label>
                      <input
                        type="date"
                        required
                        value={confirmedDate}
                        onChange={(e) => setConfirmedDate(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 outline-none focus:border-emerald-600"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-semibold text-slate-700">
                        Confirmed Units Donated *
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="10"
                        required
                        value={confirmedUnits}
                        onChange={(e) => setConfirmedUnits(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 outline-none focus:border-emerald-600"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">
                      Optional Requester Notes
                    </label>
                    <input
                      type="text"
                      value={verificationNotes}
                      onChange={(e) => setVerificationNotes(e.target.value)}
                      placeholder="e.g. Confirmed with hospital blood bank coordinator..."
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 outline-none focus:border-emerald-600"
                    />
                  </div>

                  <p className="text-[11px] text-emerald-800">
                    Note: Submitting confirmation marks this as <strong>REQUESTER_CONFIRMED</strong>. It will be sent to the Admin Verification Queue. Official E-Certificates are generated exclusively upon Admin approval.
                  </p>
                </div>
              ) : (
                <div className="space-y-3 rounded-2xl border border-red-100 bg-red-50/40 p-4">
                  <div>
                    <label className="mb-1 block font-semibold text-red-900">
                      Reason for Rejection * (Mandatory)
                    </label>
                    <textarea
                      required
                      rows={3}
                      value={rejectionReason}
                      onChange={(e) => setRejectionReason(e.target.value)}
                      placeholder="State why this donation cannot be confirmed (e.g. donor did not arrive, wrong hospital, hospital records show no donation)..."
                      className="w-full rounded-xl border border-red-200 bg-white p-2.5 outline-none focus:border-red-600 text-slate-800"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setVerificationModalPart(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={actionLoading}
                  className={`rounded-xl px-5 py-2 font-bold text-white shadow-xs disabled:opacity-60 ${
                    confirmationMode === 'CONFIRM'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-red-600 hover:bg-red-700'
                  }`}
                >
                  {actionLoading
                    ? 'Submitting...'
                    : confirmationMode === 'CONFIRM'
                    ? 'Confirm Donation'
                    : 'Submit Rejection'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  )
}
