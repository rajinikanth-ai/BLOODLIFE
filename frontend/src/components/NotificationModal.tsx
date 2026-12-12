import { useState } from 'react'
import {
  Bell,
  X,
  CheckCheck,
  Building,
  Clock,
  HeartHandshake,
  ThumbsDown,
  CheckCircle,
  FileCheck,
  Phone,
  Mail,
  Lock,
  ShieldCheck,
  Calendar,
  User,
} from 'lucide-react'
import {
  markNotificationRead,
  type NotificationDetailed,
  acceptParticipation,
  rejectParticipation,
  retryFailedNotification,
} from '../services/lifecycle'

interface NotificationModalProps {
  notifications: NotificationDetailed[]
  isOpen: boolean
  onClose: () => void
  onRefresh: () => void
  onOpenReportModal?: (partId: number) => void
}

const ACCEPTED_OR_ACTIVE_STATUSES = new Set([
  'ACCEPTED',
  'DONATION_REPORTED',
  'REQUESTER_CONFIRMED',
  'VERIFICATION_PENDING',
  'ADMIN_APPROVED',
  'CLARIFICATION_REQUIRED',
  'COMPLETED',
  'CERTIFICATE_ISSUED',
])

export default function NotificationModal({
  notifications,
  isOpen,
  onClose,
  onRefresh,
  onOpenReportModal,
}: NotificationModalProps) {
  const [selectedNotifId, setSelectedNotifId] = useState<number | null>(null)
  const [actionLoadingId, setActionLoadingId] = useState<number | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  if (!isOpen) return null

  const defaultNotif =
    notifications.find((n) => n.participation_status === 'PENDING') ||
    notifications[0] ||
    null

  const selectedNotif =
    notifications.find((n) => n.id === selectedNotifId) || defaultNotif

  const handleSelectNotification = async (notif: NotificationDetailed) => {
    setSelectedNotifId(notif.id)
    setFeedback(null)
    if (!notif.is_read) {
      try {
        await markNotificationRead(notif.id)
        onRefresh()
      } catch (err) {
        console.error('Failed to mark read:', err)
      }
    }
  }

  const handleAccept = async (notif: NotificationDetailed) => {
    if (!notif.participation_id) return
    setActionLoadingId(notif.participation_id)
    setSelectedNotifId(notif.id)
    setFeedback(null)
    try {
      await acceptParticipation(notif.participation_id)
      setFeedback({
        type: 'success',
        text: 'Request accepted! Requestor contact details are now unlocked below for coordination.',
      })
      onRefresh()
    } catch (err: unknown) {
      const message =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setFeedback({
        type: 'error',
        text: typeof message === 'string' ? message : 'Failed to accept request.',
      })
    } finally {
      setActionLoadingId(null)
    }
  }

  const handleReject = async (notif: NotificationDetailed) => {
    if (!notif.participation_id) return
    if (!window.confirm('Are you sure you want to reject this blood request? You will not be able to accept it later.')) {
      return
    }

    setActionLoadingId(notif.participation_id)
    setSelectedNotifId(notif.id)
    setFeedback(null)
    try {
      await rejectParticipation(notif.participation_id)
      setFeedback({
        type: 'success',
        text: 'You have rejected this request. It has been moved out of your pending alerts.',
      })
      onRefresh()
    } catch (err: unknown) {
      const message =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setFeedback({
        type: 'error',
        text: typeof message === 'string' ? message : 'Failed to reject request.',
      })
    } finally {
      setActionLoadingId(null)
    }
  }

  const handleRetryDelivery = async (notif: NotificationDetailed) => {
    setActionLoadingId(notif.id)
    setFeedback(null)
    try {
      await retryFailedNotification(notif.id)
      setFeedback({ type: 'success', text: 'Notification delivered to your in-app inbox.' })
      onRefresh()
    } catch (error: unknown) {
      const message =
        typeof error === 'object' && error !== null && 'response' in error
          ? (error as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setFeedback({ type: 'error', text: typeof message === 'string' ? message : 'Notification retry failed.' })
    } finally {
      setActionLoadingId(null)
    }
  }

  const isContactUnlocked = Boolean(
    selectedNotif?.participation_status &&
      ACCEPTED_OR_ACTIVE_STATUSES.has(selectedNotif.participation_status)
  )

  const unlockedPhone =
    selectedNotif?.requester_phone || selectedNotif?.request?.requester_phone || null
  const unlockedEmail =
    selectedNotif?.requester_email || selectedNotif?.request?.requester_email || null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
      <div className="flex h-[90vh] max-h-[760px] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl md:flex-row">
        {/* Left Side: Notification List */}
        <div className="flex w-full flex-col border-b border-slate-100 md:w-5/12 md:border-b-0 md:border-r">
          <div className="flex items-center justify-between border-b border-slate-100 p-4">
            <div className="flex items-center gap-2">
              <div className="rounded-lg bg-red-50 p-2 text-red-600">
                <Bell size={18} />
              </div>
              <h3 className="font-bold text-slate-900">
                Notifications ({notifications.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 md:hidden"
            >
              <X size={18} />
            </button>
          </div>

          <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
            {notifications.length > 0 ? (
              notifications.map((n) => {
                const isPendingMatch = n.participation_status === 'PENDING' && Boolean(n.participation_id)
                const isBusy = actionLoadingId === n.participation_id
                return (
                  <div
                    key={n.id}
                    className={`p-4 transition ${
                      selectedNotif?.id === n.id
                        ? 'bg-red-50/70'
                        : !n.is_read
                          ? 'bg-slate-50 font-medium'
                          : 'hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleSelectNotification(n)}
                      className="w-full text-left"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                              n.notification_type === 'blood_request_match'
                                ? 'bg-red-100 text-red-800'
                                : n.notification_type === 'donation_verified'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-blue-100 text-blue-800'
                            }`}
                          >
                            {n.notification_type === 'blood_request_match'
                              ? 'Emergency Match'
                              : n.notification_type === 'donation_verified'
                                ? 'Verified'
                                : 'Update'}
                          </span>
                          {n.participation_status && (
                            <span
                              className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                                n.participation_status === 'PENDING'
                                  ? 'bg-amber-100 text-amber-800'
                                  : n.participation_status === 'ACCEPTED'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : n.participation_status === 'DECLINED'
                                      ? 'bg-slate-200 text-slate-600'
                                      : 'bg-blue-100 text-blue-800'
                              }`}
                            >
                              {n.participation_status}
                            </span>
                          )}
                        </div>
                        {!n.is_read && (
                          <span className="h-2 w-2 rounded-full bg-red-600 shrink-0 mt-1" />
                        )}
                      </div>

                      <p className="mt-1.5 text-xs font-bold text-slate-900 line-clamp-1">
                        {n.title}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 line-clamp-2">
                        {n.message}
                      </p>
                      <span className="mt-1.5 block text-[10px] text-slate-400">
                        {new Date(n.created_at).toLocaleString()}
                      </span>
                    </button>

                    {/* Quick inline Accept / Reject actions for actionable pending requests */}
                    {isPendingMatch && (
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAccept(n)}
                          className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-60"
                        >
                          <HeartHandshake size={13} />
                          {isBusy ? 'Processing...' : 'Accept Request'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReject(n)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                        >
                          <ThumbsDown size={12} />
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                )
              })
            ) : (
              <div className="p-8 text-center text-xs text-slate-400">
                No notifications logged yet.
              </div>
            )}
          </div>
        </div>

        {/* Right Side: Detailed View with Accept / Reject & Contact Exchange */}
        <div className="flex flex-1 flex-col overflow-y-auto p-5 sm:p-7">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Request Details & Response
            </h4>
            <button
              type="button"
              onClick={onClose}
              className="hidden rounded-xl p-2 text-slate-400 hover:bg-slate-100 md:block"
            >
              <X size={18} />
            </button>
          </div>

          {selectedNotif ? (
            <div className="mt-4 flex-1 space-y-5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedNotif.request_id !== null && selectedNotif.request_id > 0 && (
                    <span className="rounded-md bg-red-50 px-2.5 py-0.5 text-xs font-bold text-red-700">
                      Request #{selectedNotif.request_id}
                    </span>
                  )}
                  {selectedNotif.participation_status && (
                    <span className="rounded-md bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700">
                      Your Response: {selectedNotif.participation_status}
                    </span>
                  )}
                </div>
                <h3 className="mt-2 text-lg font-bold text-slate-900">
                  {selectedNotif.title}
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  {selectedNotif.message}
                </p>
                <p className="mt-2 text-[11px] text-slate-500">
                  Delivery: {selectedNotif.delivery_status} · {selectedNotif.delivery_channel}
                  {selectedNotif.delivered_at ? ` · ${new Date(selectedNotif.delivered_at).toLocaleString()}` : ''}
                  {` · ${selectedNotif.delivery_attempts} attempt(s)`}
                </p>
                {selectedNotif.delivery_status === 'FAILED' && (
                  <div className="mt-2">
                    {selectedNotif.failure_reason && <p className="text-xs text-red-700">{selectedNotif.failure_reason}</p>}
                    <button
                      type="button"
                      disabled={actionLoadingId === selectedNotif.id}
                      onClick={() => void handleRetryDelivery(selectedNotif)}
                      className="mt-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 disabled:opacity-50"
                    >
                      Retry delivery
                    </button>
                  </div>
                )}
              </div>

              {/* Request Details Box */}
              {selectedNotif.request ? (
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 space-y-4 text-xs">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <div>
                      <span className="text-slate-400 font-semibold">Requester:</span>
                      <p className="font-bold text-slate-800">
                        {selectedNotif.request.requester_name}
                      </p>
                    </div>

                    {selectedNotif.request.patient_name && (
                      <div>
                        <span className="text-slate-400 font-semibold">Patient Name:</span>
                        <p className="font-bold text-slate-800 flex items-center gap-1">
                          <User size={12} className="text-slate-400" />
                          {selectedNotif.request.patient_name}
                        </p>
                      </div>
                    )}

                    <div>
                      <span className="text-slate-400 font-semibold">Required Group:</span>
                      <p className="text-base font-extrabold text-red-600">
                        {selectedNotif.request.blood_group}
                      </p>
                    </div>

                    <div>
                      <span className="text-slate-400 font-semibold">Units Required:</span>
                      <p className="font-bold text-slate-800">
                        {selectedNotif.request.units_required} unit(s) ({selectedNotif.request.units_fulfilled} fulfilled)
                      </p>
                    </div>

                    <div>
                      <span className="text-slate-400 font-semibold">Priority / Urgency:</span>
                      <p className="font-bold uppercase text-red-700">
                        {selectedNotif.request.urgency}
                      </p>
                    </div>

                    <div>
                      <span className="text-slate-400 font-semibold">Request Status:</span>
                      <p className="font-bold capitalize text-slate-700">
                        {selectedNotif.request.status}
                      </p>
                    </div>

                    <div>
                      <span className="text-slate-400 font-semibold">Created Date:</span>
                      <p className="text-slate-700">
                        {new Date(selectedNotif.request.created_at).toLocaleDateString()}
                      </p>
                    </div>

                    {selectedNotif.request.required_date && (
                      <div>
                        <span className="text-slate-400 font-semibold">Needed By Date:</span>
                        <p className="font-bold text-red-700 flex items-center gap-1">
                          <Calendar size={12} />
                          {selectedNotif.request.required_date}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="border-t border-slate-200/70 pt-3">
                    <div className="flex items-start gap-2">
                      <Building size={15} className="mt-0.5 shrink-0 text-slate-400" />
                      <div>
                        <span className="font-bold text-slate-800">{selectedNotif.request.hospital_name}</span>
                        <p className="text-slate-500">
                          {selectedNotif.request.locality ? `${selectedNotif.request.locality}, ` : ''}{selectedNotif.request.city}
                        </p>
                        {selectedNotif.request.notes && (
                          <p className="mt-1 text-slate-600 italic">
                            Note: {selectedNotif.request.notes}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Contact Exchange Box: Unlocked ONLY after Donor Accepts */}
              {selectedNotif.participation_id && (
                isContactUnlocked ? (
                  <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50/70 p-4 text-xs space-y-2">
                    <div className="flex items-center gap-2 font-bold text-emerald-900">
                      <ShieldCheck size={16} className="text-emerald-600" />
                      <span>Contact Details Unlocked (Authorized Mutual Coordination)</span>
                    </div>
                    <p className="text-emerald-800">
                      Your phone number and email have been shared with the requester, and you can reach the requester directly below:
                    </p>
                    <div className="grid gap-2 sm:grid-cols-2 pt-1">
                      <div className="rounded-xl bg-white p-3 border border-emerald-100">
                        <span className="text-[11px] font-semibold text-slate-400">Requestor Contact Phone</span>
                        {unlockedPhone ? (
                          <a
                            href={`tel:${unlockedPhone}`}
                            className="mt-0.5 flex items-center gap-1.5 font-bold text-emerald-700 hover:underline"
                          >
                            <Phone size={13} />
                            {unlockedPhone}
                          </a>
                        ) : (
                          <p className="mt-0.5 text-slate-500">Not provided — use email below</p>
                        )}
                      </div>
                      <div className="rounded-xl bg-white p-3 border border-emerald-100">
                        <span className="text-[11px] font-semibold text-slate-400">Requestor Email</span>
                        {unlockedEmail ? (
                          <a
                            href={`mailto:${unlockedEmail}`}
                            className="mt-0.5 flex items-center gap-1.5 font-bold text-emerald-700 hover:underline break-all"
                          >
                            <Mail size={13} />
                            {unlockedEmail}
                          </a>
                        ) : (
                          <p className="mt-0.5 text-slate-500">Unavailable</p>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs flex items-start gap-2.5 text-slate-600">
                    <Lock size={16} className="shrink-0 text-slate-400 mt-0.5" />
                    <div>
                      <span className="font-bold text-slate-800">Private Contact Protection Active: </span>
                      Phone numbers and email addresses are hidden until you click <strong>Accept Request</strong>. If you reject, neither party receives private contact information.
                    </div>
                  </div>
                )
              )}

              {feedback && (
                <div
                  className={`rounded-xl border p-3 text-xs font-semibold ${
                    feedback.type === 'success'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              {/* Action Buttons based on Participation Status */}
              <div className="border-t border-slate-100 pt-4">
                {selectedNotif.participation_status === 'PENDING' ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleAccept(selectedNotif)}
                      disabled={actionLoadingId === selectedNotif.participation_id}
                      className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-red-700 disabled:opacity-60"
                    >
                      <HeartHandshake size={16} />
                      {actionLoadingId === selectedNotif.participation_id ? 'Processing...' : 'Accept Request'}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleReject(selectedNotif)}
                      disabled={actionLoadingId === selectedNotif.participation_id}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                    >
                      <ThumbsDown size={15} />
                      Reject Request
                    </button>
                  </div>
                ) : selectedNotif.participation_status === 'ACCEPTED' ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-emerald-50 p-4">
                    <div className="flex items-center gap-2 text-xs font-bold text-emerald-800">
                      <CheckCircle size={18} />
                      <span>You accepted this request. Contact exchange is active.</span>
                    </div>

                    {selectedNotif.participation_id && onOpenReportModal && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenReportModal(selectedNotif.participation_id!)
                          onClose()
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                      >
                        <FileCheck size={14} />
                        Report Completed Donation
                      </button>
                    )}
                  </div>
                ) : selectedNotif.participation_status === 'DECLINED' ? (
                  <div className="rounded-xl bg-slate-100 p-4 text-xs font-semibold text-slate-700">
                    You rejected this blood request. Private contact information was never exchanged.
                  </div>
                ) : selectedNotif.participation_status === 'DONATION_REPORTED' ||
                  selectedNotif.participation_status === 'VERIFICATION_PENDING' ? (
                  <div className="rounded-xl bg-blue-50 p-4 text-xs font-semibold text-blue-800">
                    <div className="flex items-center gap-2">
                      <Clock size={16} />
                      <span>Donation reported! Awaiting Stage 1 requester confirmation.</span>
                    </div>
                  </div>
                ) : selectedNotif.participation_status === 'REQUESTER_CONFIRMED' ? (
                  <div className="rounded-xl bg-indigo-50 p-4 text-xs font-semibold text-indigo-800">
                    <div className="flex items-center gap-2">
                      <ShieldCheck size={16} />
                      <span>Requester confirmed your donation! Queued for Stage 2 Admin approval & certificate issuance.</span>
                    </div>
                  </div>
                ) : selectedNotif.participation_status === 'COMPLETED' ||
                  selectedNotif.participation_status === 'CERTIFICATE_ISSUED' ? (
                  <div className="rounded-xl bg-emerald-50 p-4 text-xs font-bold text-emerald-800">
                    <div className="flex items-center gap-2">
                      <CheckCheck size={18} />
                      <span>Donation completed and approved! Your E-Certificate is available in My Donation History.</span>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center p-8 text-center text-xs text-slate-400">
              No notifications available right now.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
