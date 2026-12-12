import api from './api'

export interface AccountReviewSummary {
  verified_accounts: number
  unverified_accounts: number
  under_review: number
  suspicious_email_domains: string[]
  disposable_email_registrations: number
  repeated_failed_verification_attempts: number
  flagged_donor_accounts: number
  flagged_requester_accounts: number
  confirmed_fraudulent_accounts: number
  suspended_accounts: number
}

export interface AccountReviewItem {
  id: number
  full_name: string
  email: string
  role: 'donor' | 'requester'
  is_active: boolean
  is_verified: boolean
  email_verification_status: string
  email_verified_at: string | null
  email_review_method?: string | null
  email_reviewed_at?: string | null
  email_reviewed_by?: number | null
  email_review_note?: string | null
  registration_reference?: string | null
  profile_completion_status?: string
  account_information_request?: string | null
  risk_score: number
  risk_level: string
  risk_signals: string[]
  review_status: string
  flagged_reason: string | null
  verification_failed_attempts: number
  created_at: string
  account_reviewed_at: string | null
  account_approval_status: string
  email_admin_approved: boolean
  phone?: string | null
  date_of_birth?: string | null
  gender?: string | null
  state?: string | null
  district?: string | null
  city?: string | null
  pin_code?: string | null
  terms_accepted?: boolean
  terms_accepted_at?: string | null
  terms_version?: string | null
}

export interface AccountAuditEntry {
  id: number
  actor_user_id: number
  target_user_id: number
  action: string
  reason: string
  created_at: string
}

export interface AdminAccountDetails {
  account: Record<string, unknown>
  donor_profile: Record<string, unknown> | null
  blood_requests: Array<Record<string, unknown>>
  responses: Array<Record<string, unknown>>
  donation_history: Array<Record<string, unknown>>
  certificates: Array<Record<string, unknown>>
  notifications: Array<Record<string, unknown>>
  verification_records: Array<Record<string, unknown>>
  account_audit: Array<Record<string, unknown>>
}

export type AccountReviewAction =
  | 'approve'
  | 'reject'
  | 'suspend'
  | 'restore'
  | 'flag'
  | 'confirm_fraud'
  | 'confirm_violation'

export interface AccountReviewResult {
  success: boolean
  user_id: number
  action: AccountReviewAction
  is_verified: boolean
  is_active: boolean
  risk_level: string
  review_status: string
  notification_delivery: string | null
}

export const getAccountReviewSummary = async (): Promise<AccountReviewSummary> => {
  const response = await api.get<AccountReviewSummary>('/api/admin/accounts/review-summary')
  return response.data
}

export const getAccountReviewQueue = async (): Promise<AccountReviewItem[]> => {
  const response = await api.get<AccountReviewItem[]>('/api/admin/accounts/review-queue')
  return response.data
}

export const reviewAccount = async (
  userId: number,
  action: AccountReviewAction,
  reason: string,
) => {
  const response = await api.post<AccountReviewResult>(`/api/admin/accounts/${userId}/review`, { action, reason })
  return response.data
}

export const getAccountAuditHistory = async (userId: number): Promise<AccountAuditEntry[]> => {
  const response = await api.get<AccountAuditEntry[]>(`/api/admin/accounts/${userId}/audit`)
  return response.data
}

export const getAdminAccountDetails = async (userId: number): Promise<AdminAccountDetails> => {
  const response = await api.get<AdminAccountDetails>(`/api/admin/accounts/${userId}`)
  return response.data
}

export const reviewAccountEmail = async (
  userId: number,
  action: 'review_pending' | 'reviewed' | 'verified_manually' | 'rejected',
  evidenceNote: string,
  reason = '',
  method?: string,
) => {
  const response = await api.post(`/api/admin/accounts/${userId}/email-review`, {
    action,
    evidence_note: evidenceNote,
    reason,
    method,
  })
  return response.data
}

export const requestAccountInformation = async (userId: number, message: string) => {
  const response = await api.post(`/api/admin/accounts/${userId}/request-information`, { message })
  return response.data
}
