import api from './api'

export type ParticipationStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'DONATION_REPORTED'
  | 'REQUESTER_CONFIRMED'
  | 'REQUESTER_REJECTED'
  | 'VERIFICATION_PENDING'
  | 'ADMIN_APPROVED'
  | 'ADMIN_REJECTED'
  | 'CLARIFICATION_REQUIRED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'CERTIFICATE_ISSUED'
  | 'CERTIFICATE_REVOKED'

export interface RequestSummary {
  id: number
  requester_name: string
  patient_name?: string | null
  blood_group: string
  component_types?: string[]
  units_required: number
  units_fulfilled: number
  hospital_name: string
  city: string
  locality?: string | null
  urgency: string
  status: string
  required_date?: string | null
  requester_phone?: string | null
  requester_email?: string | null
  notes?: string | null
  created_at: string
}

export interface DonationParticipation {
  id: number
  request_id: number
  donor_id: number
  donor_user_id: number
  status: ParticipationStatus
  accepted_at?: string | null
  declined_at?: string | null
  expired_at?: string | null
  donation_reported_at?: string | null
  donation_date?: string | null
  units_donated: number
  hospital_name?: string | null
  hospital_location?: string | null
  proof_reference?: string | null
  donor_notes?: string | null
  requester_user_id?: number | null
  requester_confirmation_status?: string | null
  requester_confirmed_at?: string | null
  requester_confirmed_date?: string | null
  requester_confirmed_units?: number | null
  requester_rejection_reason?: string | null
  requester_notes?: string | null
  admin_user_id?: number | null
  admin_decision?: string | null
  admin_decision_at?: string | null
  admin_notes?: string | null
  clarification_requested_at?: string | null
  clarification_notes?: string | null
  has_discrepancy?: boolean
  discrepancy_details?: string | null
  verified_at?: string | null
  completed_at?: string | null
  cancelled_at?: string | null
  created_at: string
  updated_at: string
  contact_exchange_unlocked?: boolean
  donor_name?: string | null
  donor_blood_group?: string | null
  donor_phone?: string | null
  donor_email?: string | null
  donor_city?: string | null
  donor_locality?: string | null
  donor_is_available?: boolean | null
  requester_phone?: string | null
  requester_email?: string | null
  request?: RequestSummary | null
}

export interface ContactExchangeData {
  participation_id: number
  request_id: number
  status: ParticipationStatus
  accepted_at?: string | null
  contact_exchange_unlocked: boolean
  donor_name: string
  donor_phone?: string | null
  donor_email?: string | null
  donor_blood_group?: string | null
  donor_city?: string | null
  donor_locality?: string | null
  donor_is_available?: boolean | null
  requester_name: string
  requester_phone?: string | null
  requester_email?: string | null
  patient_name?: string | null
  hospital_name: string
  hospital_address: string
  required_date?: string | null
  notes?: string | null
}

export interface AdminOverviewStats {
  total_users: number
  total_donors: number
  available_donors: number
  total_requests: number
  open_requests: number
  matched_requests: number
  fulfilled_requests: number
  cancelled_requests: number
  pending_participations: number
  accepted_participations: number
  pending_verifications: number
  completed_donations: number
  issued_certificates: number
  revoked_certificates: number
}

export interface AdminRequestItem {
  id: number
  requester_id: number
  requester_name: string
  blood_group: string
  component_types: string[]
  current_search_radius_km: number
  units_required: number
  units_fulfilled: number
  hospital_name: string
  city: string
  locality?: string | null
  urgency: string
  status: string
  accepted_count: number
  pending_count: number
  delivered_notification_count: number
  failed_notification_count: number
  created_at: string
}

export interface DonationReportInput {
  donation_date: string
  hospital_name: string
  hospital_location: string
  units_donated: number
  proof_reference?: string | null
  donor_notes?: string | null
}

export interface DonationVerificationInput {
  outcome: 'VERIFIED' | 'REJECTED'
  units_verified: number
  verification_notes?: string | null
}

export interface RequesterConfirmationInput {
  confirmation: 'CONFIRM' | 'REJECT'
  confirmed_date?: string | null
  confirmed_units?: number | null
  rejection_reason?: string | null
  notes?: string | null
}

export interface AdminDecisionInput {
  decision: 'APPROVE' | 'REJECT' | 'REQUEST_CLARIFICATION'
  admin_notes: string
}

export interface AdminDonationQueueItem {
  participation_id: number
  request_id: number
  status: string
  donor_user_id: number
  donor_name: string
  donor_email?: string | null
  donor_blood_group?: string | null
  requester_user_id: number
  requester_name: string
  requester_email?: string | null
  hospital_name: string
  hospital_location: string
  donor_reported_date?: string | null
  donor_reported_units: number
  donor_proof_reference?: string | null
  donor_notes?: string | null
  donation_reported_at?: string | null
  requester_confirmation_status?: string | null
  requester_confirmed_date?: string | null
  requester_confirmed_units?: number | null
  requester_confirmed_at?: string | null
  requester_rejection_reason?: string | null
  requester_notes?: string | null
  has_discrepancy: boolean
  discrepancy_details?: string | null
  admin_decision?: string | null
  admin_notes?: string | null
  admin_decision_at?: string | null
  certificate_id?: number | null
  certificate_number?: string | null
  certificate_status?: string | null
  created_at: string
  updated_at: string
}

export interface AuditLogEntry {
  id: number
  participation_id: number
  request_id?: number | null
  performed_by_name: string
  performed_by_role: string
  action: string
  decision?: string | null
  reason_or_notes?: string | null
  previous_status?: string | null
  updated_status: string
  created_at: string
}

export interface DonationRecord {
  id: number
  participation_id?: number | null
  request_id?: number | null
  donor_id: number
  donor_user_id: number
  donor_name: string
  blood_group: string
  units_donated: number
  donation_date: string
  hospital_name: string
  hospital_location: string
  verification_status: string
  verifier_name: string
  verifier_role: string
  verification_timestamp: string
  verification_notes?: string | null
  certificate_issued: boolean
  certificate_id?: number | null
  certificate_number?: string | null
  created_at: string
}

export interface PublicCertificateVerify {
  certificate_number: string
  donor_name: string
  donation_date: string
  hospital_name: string
  hospital_location: string
  blood_group?: string | null
  units_donated?: number
  status?: string
  verification_status: string
  issued_at: string
  issuer: string
  is_valid: boolean
  revoked_at?: string | null
  disclaimer: string
}

export interface DeferralStatus {
  deferral_days: number
  description: string
  next_eligible_date?: string | null
  is_currently_eligible: boolean
  days_remaining: number
}

export interface NotificationDetailed {
  id: number
  recipient_user_id: number
  request_id: number | null
  notification_type: string
  title: string
  message: string
  is_read: boolean
  created_at: string
  read_at?: string | null
  delivery_channel: string
  delivery_status: string
  delivery_attempts: number
  sent_at?: string | null
  delivered_at?: string | null
  failed_at?: string | null
  failure_reason?: string | null
  request?: RequestSummary | null
  participation_id?: number | null
  participation_status?: ParticipationStatus | null
  requester_phone?: string | null
  requester_email?: string | null
}

// --------------------------------------------------
// API CLIENT CALLS
// --------------------------------------------------

export const getMyParticipations = async (): Promise<DonationParticipation[]> => {
  const response = await api.get<DonationParticipation[]>('/api/lifecycle/participations/my')
  return response.data
}

export const retryFailedNotification = async (notificationId: number): Promise<void> => {
  await api.post(`/api/notifications/${notificationId}/retry`)
}

export const getAcceptedParticipations = async (): Promise<DonationParticipation[]> => {
  const response = await api.get<DonationParticipation[]>('/api/lifecycle/participations/accepted')
  return response.data
}

export const acceptParticipation = async (
  participationId: number
): Promise<DonationParticipation> => {
  const response = await api.post<DonationParticipation>(
    `/api/lifecycle/participations/${participationId}/accept`
  )
  return response.data
}

export const declineParticipation = async (
  participationId: number
): Promise<DonationParticipation> => {
  const response = await api.post<DonationParticipation>(
    `/api/lifecycle/participations/${participationId}/decline`
  )
  return response.data
}

export const rejectParticipation = async (
  participationId: number
): Promise<DonationParticipation> => {
  const response = await api.post<DonationParticipation>(
    `/api/lifecycle/participations/${participationId}/reject`
  )
  return response.data
}

export const getContactExchange = async (
  participationId: number
): Promise<ContactExchangeData> => {
  const response = await api.get<ContactExchangeData>(
    `/api/lifecycle/participations/${participationId}/contact-exchange`
  )
  return response.data
}

export const reportDonation = async (
  participationId: number,
  data: DonationReportInput
): Promise<DonationParticipation> => {
  const response = await api.post<DonationParticipation>(
    `/api/lifecycle/participations/${participationId}/report-donation`,
    data
  )
  return response.data
}

export const getRequestParticipations = async (
  requestId: number
): Promise<DonationParticipation[]> => {
  const response = await api.get<DonationParticipation[]>(
    `/api/lifecycle/requests/${requestId}/participations`
  )
  return response.data
}

export const verifyDonationAction = async (
  participationId: number,
  data: DonationVerificationInput
): Promise<{ status: string; message: string; participation: DonationParticipation }> => {
  const response = await api.post(
    `/api/lifecycle/participations/${participationId}/verify`,
    data
  )
  return response.data
}

export const requesterConfirmDonation = async (
  participationId: number,
  data: RequesterConfirmationInput
): Promise<DonationParticipation> => {
  const response = await api.post<DonationParticipation>(
    `/api/lifecycle/participations/${participationId}/requester-confirm`,
    data
  )
  return response.data
}

export const getAdminDonationQueue = async (): Promise<AdminDonationQueueItem[]> => {
  const response = await api.get<AdminDonationQueueItem[]>('/api/admin/donation-verifications')
  return response.data
}

export const getAdminOverview = async (): Promise<AdminOverviewStats> => {
  const response = await api.get<AdminOverviewStats>('/api/admin/overview')
  return response.data
}

export const getAdminRequests = async (): Promise<AdminRequestItem[]> => {
  const response = await api.get<AdminRequestItem[]>('/api/admin/requests')
  return response.data
}

export const moderateAdminRequest = async (
  requestId: number,
  action: 'cancel' | 'reopen',
  reason: string
): Promise<{ success: boolean; request_id: number; status: string; message: string }> => {
  const response = await api.patch(`/api/admin/requests/${requestId}/moderate`, {
    action,
    reason,
  })
  return response.data
}

export const triggerAdminBackup = async (): Promise<{
  success: boolean
  message: string
  backup_file?: string
}> => {
  const response = await api.post('/api/admin/backup')
  return response.data
}

export const submitAdminDecision = async (
  participationId: number,
  data: AdminDecisionInput
): Promise<{
  status: string
  message: string
  participation: DonationParticipation
  certificate_number?: string
}> => {
  const response = await api.post(
    `/api/admin/donation-verifications/${participationId}/decision`,
    data
  )
  return response.data
}

export const getParticipationAuditTrail = async (
  participationId: number
): Promise<AuditLogEntry[]> => {
  const response = await api.get<AuditLogEntry[]>(
    `/api/lifecycle/participations/${participationId}/audit-trail`
  )
  return response.data
}

export const revokeCertificateAdmin = async (
  certificateId: number,
  revocationReason: string
): Promise<{ success: boolean; message: string; status: string }> => {
  const response = await api.post(`/api/admin/certificates/${certificateId}/revoke`, {
    revocation_reason: revocationReason,
  })
  return response.data
}

export const getMyDonationHistory = async (): Promise<DonationRecord[]> => {
  const response = await api.get<DonationRecord[]>('/api/lifecycle/history')
  return response.data
}

export const downloadCertificatePdf = async (
  certificateId: number,
  certificateNumber: string
): Promise<void> => {
  const response = await api.get(`/api/lifecycle/certificates/${certificateId}/download`, {
    responseType: 'blob',
  })

  // Trigger browser download
  const blob = new Blob([response.data], { type: 'application/pdf' })
  const url = window.URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `BloodLife-Certificate-${certificateNumber}.pdf`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  window.URL.revokeObjectURL(url)
}

export const publicVerifyCertificate = async (
  verificationCode: string
): Promise<PublicCertificateVerify> => {
  const response = await api.get<PublicCertificateVerify>(
    `/api/lifecycle/certificates/public-verify/${verificationCode}`
  )
  return response.data
}

export const getDonorDeferralStatus = async (): Promise<DeferralStatus> => {
  const response = await api.get<DeferralStatus>('/api/lifecycle/deferral-status')
  return response.data
}

export const getDetailedNotifications = async (): Promise<NotificationDetailed[]> => {
  const response = await api.get<NotificationDetailed[]>('/api/notifications')
  return response.data
}

export const markNotificationRead = async (id: number): Promise<void> => {
  await api.patch(`/api/notifications/${id}/read`)
}

export const markAllNotificationsAsRead = async (): Promise<void> => {
  await api.patch('/api/notifications/read-all')
}
