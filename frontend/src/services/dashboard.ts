import api from './api'

export type BloodGroup =
  | 'A+'
  | 'A-'
  | 'B+'
  | 'B-'
  | 'AB+'
  | 'AB-'
  | 'O+'
  | 'O-'

export type RequestUrgency = 'critical' | 'high' | 'normal'

export type RequestStatus =
  | 'open'
  | 'matched'
  | 'fulfilled'
  | 'cancelled'

// --------------------------------------------------
// DONOR PROFILE TYPES
// --------------------------------------------------

export interface DonorProfile {
  id: number
  user_id: number
  full_name?: string | null
  email?: string | null
  blood_group: BloodGroup
  phone: string | null
  profile_photo_url?: string | null
  address?: string | null
  preferred_contact_method?: 'phone' | 'sms' | 'email' | null
  emergency_available?: boolean
  availability_status?: 'AVAILABLE' | 'TEMPORARILY_UNAVAILABLE' | 'PERMANENTLY_UNAVAILABLE'
  profile_completion_percentage?: number
  verified_contact_status?: string
  eligibility_status?: string
  city: string
  locality: string | null
  latitude: number | null
  longitude: number | null
  is_available: boolean
  discovery_consent: boolean
  last_donation_date: string | null
  date_of_birth?: string | null
  gender?: string | null
  state?: string | null
  district?: string | null
  pin_code?: string | null
}

export interface DonorProfileInput {
  blood_group: BloodGroup
  full_name?: string | null
  phone?: string | null
  profile_photo_url?: string | null
  address?: string | null
  preferred_contact_method?: 'phone' | 'sms' | 'email' | null
  emergency_available?: boolean
  availability_status?: 'AVAILABLE' | 'TEMPORARILY_UNAVAILABLE' | 'PERMANENTLY_UNAVAILABLE'
  city: string
  locality?: string | null
  latitude?: number | null
  longitude?: number | null
  discovery_consent?: boolean
  last_donation_date?: string | null
  date_of_birth?: string | null
  gender?: string | null
  state?: string | null
  district?: string | null
  pin_code?: string | null
}

// --------------------------------------------------
// NEARBY DONOR TYPES
// --------------------------------------------------

export interface NearbyDonor {
  id: number
  blood_group: BloodGroup
  city: string
  locality: string | null

  // Approximate coordinates for map markers (privacy preserved)
  latitude: number | null
  longitude: number | null

  is_available: boolean
  is_verified: boolean
  distance_km: number | null
}

// --------------------------------------------------
// BLOOD BANK TYPES
// --------------------------------------------------

export interface BloodBank {
  id: string
  name: string
  address: string
  city: string
  phone: string | null
  latitude: number
  longitude: number
  distance_km: number
  source: string
  is_verified: boolean
  opening_hours?: string | null
  website?: string | null
}

// --------------------------------------------------
// BLOOD REQUEST TYPES
// --------------------------------------------------

export interface BloodRequest {
  id: number
  requester_id: number
  blood_group: BloodGroup
  component_type?: 'RED_BLOOD_CELLS' | 'PRBC' | 'PLASMA' | 'PLATELETS' | 'WHOLE_BLOOD' | 'CRYOPRECIPITATE'
  component_types?: Array<'RED_BLOOD_CELLS' | 'PRBC' | 'PLASMA' | 'PLATELETS' | 'WHOLE_BLOOD' | 'CRYOPRECIPITATE'>
  eligible_donor_count?: number
  delivered_notification_count?: number
  current_search_radius_km?: number
  request_classification?: 'EMERGENCY' | 'SCHEDULED'
  expires_at?: string | null
  units_required: number
  units_fulfilled?: number
  hospital_name: string
  patient_name?: string | null
  required_date?: string | null
  contact_phone?: string | null
  city: string
  locality: string | null
  latitude: number | null
  longitude: number | null
  urgency: RequestUrgency
  status: RequestStatus
  notes: string | null
  cancellation_reason?: string | null
  created_at: string
  updated_at: string
}

export interface BloodRequestInput {
  blood_group: BloodGroup
  component_type: 'RED_BLOOD_CELLS' | 'PRBC' | 'PLASMA' | 'PLATELETS' | 'WHOLE_BLOOD' | 'CRYOPRECIPITATE'
  component_types: Array<'RED_BLOOD_CELLS' | 'PRBC' | 'PLASMA' | 'PLATELETS' | 'WHOLE_BLOOD' | 'CRYOPRECIPITATE'>
  request_classification: 'EMERGENCY' | 'SCHEDULED'
  units_required: number
  hospital_name: string
  patient_name?: string | null
  required_date?: string | null
  contact_phone?: string | null
  city: string
  locality?: string | null
  latitude?: number | null
  longitude?: number | null
  urgency: RequestUrgency
  notes?: string | null
}

// --------------------------------------------------
// NOTIFICATION TYPES
// --------------------------------------------------

export interface BloodNotification {
  id: number
  recipient_user_id: number
  request_id: number
  notification_type: string
  title: string
  message: string
  is_read: boolean
  created_at: string
  read_at: string | null
  delivery_channel: string
  delivery_status: string
  delivery_attempts: number
  sent_at: string | null
  delivered_at: string | null
  failed_at: string | null
  failure_reason: string | null
}

export interface SpecificDonorRequestResult {
  request_id: number
  participation_id: number
  status: string
  delivery_status: string
  already_exists: boolean
  eligibility_explanations: string[]
}

export interface UnreadCount {
  unread_count: number
}

// --------------------------------------------------
// DONOR PROFILE API
// --------------------------------------------------

export const getDonorProfile = async () => {
  const response = await api.get<DonorProfile>('/api/donors/me')
  return response.data
}

export const createDonorProfile = async (data: DonorProfileInput) => {
  const response = await api.post<DonorProfile>('/api/donors/me', data)
  return response.data
}

export const updateDonorProfile = async (data: Partial<DonorProfileInput>) => {
  const response = await api.patch<DonorProfile>('/api/donors/me', data)
  return response.data
}

export const updateDonorAvailability = async (
  is_available: boolean,
  availability_status?: 'AVAILABLE' | 'TEMPORARILY_UNAVAILABLE' | 'PERMANENTLY_UNAVAILABLE',
) => {
  const response = await api.patch<DonorProfile>(
    '/api/donors/me/availability',
    { is_available, availability_status }
  )
  return response.data
}

// --------------------------------------------------
// NEARBY DONOR DISCOVERY API
// --------------------------------------------------

export interface NearbyDonorParams {
  city?: string
  latitude?: number
  longitude?: number
  radius_km?: number
  blood_group?: BloodGroup | ''
  locality?: string
  compatible_only?: boolean
}

export const getNearbyDonors = async (
  params: NearbyDonorParams
): Promise<NearbyDonor[]> => {
  const response = await api.get<NearbyDonor[]>('/api/donors/nearby', {
    params: {
      ...params,
      blood_group: params.blood_group ? params.blood_group : undefined,
    },
  })
  return response.data
}

// --------------------------------------------------
// NEARBY BLOOD BANKS API
// --------------------------------------------------

export interface NearbyBloodBankParams {
  latitude?: number
  longitude?: number
  radius_km?: number
  city?: string
}

export const getNearbyBloodBanks = async (
  params: NearbyBloodBankParams
): Promise<BloodBank[]> => {
  const response = await api.get<BloodBank[]>('/api/blood-banks/nearby', {
    params,
  })
  return response.data
}

// --------------------------------------------------
// BLOOD REQUEST API
// --------------------------------------------------

export const getMyRequests = async () => {
  const response = await api.get<BloodRequest[]>('/api/requests/my')
  return response.data
}

export const getOpenRequests = async (params?: {
  city?: string
  blood_group?: BloodGroup
}) => {
  const response = await api.get<BloodRequest[]>('/api/requests', { params })
  return response.data
}

export const createBloodRequest = async (data: BloodRequestInput) => {
  const response = await api.post<BloodRequest>('/api/requests', data)
  return response.data
}

export const requestSpecificDonor = async (
  requestId: number,
  donorProfileId: number,
): Promise<SpecificDonorRequestResult> => {
  const response = await api.post<SpecificDonorRequestResult>(
    `/api/requests/${requestId}/donors/${donorProfileId}`,
  )
  return response.data
}

export const escalateRequestSearchRadius = async (
  requestId: number,
  radiusKm: 50 | 100,
): Promise<{
  request_id: number
  current_search_radius_km: number
  eligible_donor_count: number
  delivered_notification_count: number
}> => {
  const response = await api.post(`/api/requests/${requestId}/escalate`, null, {
    params: { radius_km: radiusKm },
  })
  return response.data
}

export const updateBloodRequestStatus = async (
  requestId: number,
  status: 'matched' | 'fulfilled' | 'cancelled',
  cancellationReason?: string,
) => {
  const response = await api.patch<BloodRequest>(`/api/requests/${requestId}/status`, {
    status,
    cancellation_reason: cancellationReason,
  })
  return response.data
}

// --------------------------------------------------
// NOTIFICATION API
// --------------------------------------------------

export const getNotifications = async () => {
  const response = await api.get<BloodNotification[]>('/api/notifications')
  return response.data
}

export const getUnreadCount = async () => {
  const response = await api.get<UnreadCount>('/api/notifications/unread-count')
  return response.data
}

export const markNotificationRead = async (notificationId: number) => {
  const response = await api.patch(
    `/api/notifications/${notificationId}/read`
  )
  return response.data
}
