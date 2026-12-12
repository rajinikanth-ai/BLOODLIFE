import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Activity,
  Bell,
  Droplets,
  HeartHandshake,
  MapPin,
  RefreshCw,
  ShieldCheck,
  UserRound,
  Save,
  Phone,
  Crosshair,
  AlertTriangle,
  Clock,
  FileCheck,
  Mail,
  CheckCircle2,
  ThumbsDown,
  Lock,
  Building,
  Calendar,
} from 'lucide-react'

import {
  getCurrentUser,
  logoutUser,
  type User,
} from '../services/auth'

import {
  getDonorProfile,
  createDonorProfile,
  updateDonorProfile,
  updateDonorAvailability,
  getMyRequests,
  createBloodRequest,
  type DonorProfile,
  type DonorProfileInput,
  type BloodRequest,
  type BloodGroup,
  type BloodRequestInput,
  type RequestUrgency,
} from '../services/dashboard'

import {
  getDetailedNotifications,
  getDonorDeferralStatus,
  getMyParticipations,
  acceptParticipation,
  rejectParticipation,
  type NotificationDetailed,
  type DeferralStatus,
  type DonationParticipation,
} from '../services/lifecycle'

import NearbyDonorMap from '../components/NearbyDonorMap'
import NearbyBloodBanks from '../components/NearbyBloodBanks'
import WBCDashboard from '../components/WBCDashboard'
import DonationHistory from '../components/DonationHistory'
import RequesterTracking from '../components/RequesterTracking'
import NotificationModal from '../components/NotificationModal'
import ReportDonationModal from '../components/ReportDonationModal'
import OnboardingModal from '../components/OnboardingModal'
import AnalyticsModal from '../components/AnalyticsModal'
import AccountSettingsModal from '../components/AccountSettingsModal'
import AdminVerificationQueue from '../components/AdminVerificationQueue'
import AssistanceChatbot from '../components/AssistanceChatbot'
import DashboardLayout from '../components/navigation/DashboardLayout'

function DashboardPage() {
  const navigate = useNavigate()
  const location = useLocation()

  const [user, setUser] = useState<User | null>(null)
  const [donorProfile, setDonorProfile] = useState<DonorProfile | null>(null)
  const [requests, setRequests] = useState<BloodRequest[]>([])
  const [notifications, setNotifications] = useState<NotificationDetailed[]>([])
  const [unreadCount, setUnreadCount] = useState(0)

  // Lifecycle & UX states
  const [deferralStatus, setDeferralStatus] = useState<DeferralStatus | null>(null)
  const [myParticipations, setMyParticipations] = useState<DonationParticipation[]>([])
  const [selectedPartForReport, setSelectedPartForReport] = useState<DonationParticipation | null>(null)

  // Modals
  const [isNotifModalOpen, setIsNotifModalOpen] = useState(false)
  const [isReportModalOpen, setIsReportModalOpen] = useState(false)
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(false)
  const [isAnalyticsOpen, setIsAnalyticsOpen] = useState(false)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)

  // Email verification feedback

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [requestSaving, setRequestSaving] = useState(false)
  const [locCapturing, setLocCapturing] = useState(false)

  const [error, setError] = useState('')
  const [profileMessage, setProfileMessage] = useState('')
  const [requestMessage, setRequestMessage] = useState('')

  const [form, setForm] = useState<DonorProfileInput>({
    blood_group: 'O+',
    full_name: '',
    phone: '',
    city: '',
    locality: '',
    latitude: null,
    longitude: null,
    last_donation_date: null,
    discovery_consent: false,
    profile_photo_url: null,
    address: null,
    preferred_contact_method: null,
    emergency_available: false,
    availability_status: 'AVAILABLE',
  })

  const [requestForm, setRequestForm] = useState<BloodRequestInput>({
    blood_group: 'O+',
    component_type: 'PRBC',
    component_types: ['PRBC'],
    request_classification: 'EMERGENCY',
    units_required: 1,
    hospital_name: '',
    patient_name: '',
    required_date: '',
    contact_phone: '',
    city: '',
    locality: '',
    urgency: 'normal',
    notes: '',
  })

  // Donor Request Response Tabs & Action Feedback
  const [donorTab, setDonorTab] = useState<'pending' | 'accepted' | 'rejected' | 'completed'>('pending')
  const [donorActionLoadingId, setDonorActionLoadingId] = useState<number | null>(null)
  const [donorResponseFeedback, setDonorResponseFeedback] = useState<{
    type: 'success' | 'error'
    text: string
  } | null>(null)

  const isDonor = user?.role === 'donor'

  // Discovery city
  const discoveryCity = isDonor
    ? donorProfile?.city || form.city || 'Bengaluru'
    : requestForm.city || 'Bengaluru'

  // Categorized Donor Participations
  const pendingParticipations = myParticipations.filter((p) => p.status === 'PENDING')
  const acceptedParticipations = myParticipations.filter((p) =>
    [
      'ACCEPTED',
      'DONATION_REPORTED',
      'REQUESTER_CONFIRMED',
      'VERIFICATION_PENDING',
      'CLARIFICATION_REQUIRED',
      'ADMIN_APPROVED',
    ].includes(p.status)
  )
  const rejectedParticipations = myParticipations.filter((p) =>
    ['DECLINED', 'CANCELLED', 'REQUESTER_REJECTED', 'ADMIN_REJECTED'].includes(p.status)
  )
  const completedParticipations = myParticipations.filter((p) =>
    ['COMPLETED', 'CERTIFICATE_ISSUED'].includes(p.status)
  )

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    setError('')

    try {
      const currentUser = await getCurrentUser()
      const expectedPath = currentUser.role === 'admin'
        ? '/admin'
        : currentUser.role === 'donor'
          ? '/donor'
          : '/dashboard'
      if (location.pathname !== expectedPath) {
        navigate(expectedPath, { replace: true })
        return
      }

      setUser(currentUser)
      if (!currentUser.is_active) {
        setRequests([])
        setNotifications([])
        setUnreadCount(0)
        setDonorProfile(null)
        setMyParticipations([])
        return
      }

      const [requestResult, notifsResult] = await Promise.all([
        getMyRequests(),
        getDetailedNotifications(),
      ])

      setRequests(requestResult)
      setNotifications(notifsResult)
      setUnreadCount(notifsResult.filter((n) => !n.is_read).length)

      if (currentUser.role === 'donor') {
        try {
          const [profile, deferral, participations] = await Promise.all([
            getDonorProfile(),
            getDonorDeferralStatus(),
            getMyParticipations(),
          ])

          setDonorProfile(profile)
          setDeferralStatus(deferral)
          setMyParticipations(participations)

          setForm({
            blood_group: profile.blood_group,
            full_name: profile.full_name || currentUser.full_name || '',
            phone: profile.phone || '',
            city: profile.city,
            locality: profile.locality || '',
            latitude: profile.latitude,
            longitude: profile.longitude,
            last_donation_date: profile.last_donation_date,
            discovery_consent: profile.discovery_consent,
            date_of_birth: profile.date_of_birth,
            gender: profile.gender,
            state: profile.state,
            district: profile.district,
            pin_code: profile.pin_code,
            profile_photo_url: profile.profile_photo_url,
            address: profile.address,
            preferred_contact_method: profile.preferred_contact_method,
            emergency_available: profile.emergency_available,
            availability_status: profile.availability_status,
          })
        } catch {
          setDonorProfile(null)
          setForm((prev) => ({
            ...prev,
            full_name: currentUser.full_name || '',
          }))
        }
      }

      // Check onboarding tour
      if (!localStorage.getItem('bloodlife_onboarded')) {
        setIsOnboardingOpen(true)
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : ''

      if (
        message.includes('401') ||
        message.toLowerCase().includes('unauthorized')
      ) {
        await logoutUser()
        navigate('/login')
        return
      }

      setError(
        'Unable to load your dashboard. Please check that the backend is running.'
      )
    } finally {
      setLoading(false)
    }
  }, [location.pathname, navigate])

  useEffect(() => {
    void loadDashboard()
  }, [loadDashboard])

  const handleLogout = async () => {
    await logoutUser()
    navigate('/login')
  }

  const handleOpenReportModal = (partId: number) => {
    const found = myParticipations.find((p) => p.id === partId)
    if (found) {
      setSelectedPartForReport(found)
      setIsReportModalOpen(true)
    } else {
      void getMyParticipations().then((parts) => {
        setMyParticipations(parts)
        const p = parts.find((x) => x.id === partId)
        if (p) {
          setSelectedPartForReport(p)
          setIsReportModalOpen(true)
        }
      })
    }
  }

  // CAPTURE GPS COORDINATES
  const handleCaptureLocation = () => {
    if (!navigator.geolocation) {
      setProfileMessage('Geolocation is not supported by your browser.')
      return
    }

    setLocCapturing(true)
    setProfileMessage('')

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((prev) => ({
          ...prev,
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
        }))
        setLocCapturing(false)
        setProfileMessage('GPS coordinates successfully captured.')
      },
      (geoError) => {
        setLocCapturing(false)
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setProfileMessage('Location permission denied. BloodLife will resolve coordinates using your city.')
        } else {
          setProfileMessage('Could not retrieve GPS coordinates. Your city will be used.')
        }
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  // SAVE DONOR PROFILE
  const handleProfileSubmit = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault()
    setSaving(true)
    setProfileMessage('')

    // Phone validation
    const phoneClean = form.phone?.replace(/[\s-]/g, '') || ''
    if (phoneClean && !/^\+?[0-9]{10,15}$/.test(phoneClean)) {
      setProfileMessage('Please enter a valid mobile number (10 to 15 digits).')
      setSaving(false)
      return
    }

    try {
      const profileData: DonorProfileInput = {
        blood_group: form.blood_group,
        full_name: form.full_name?.trim() || null,
        phone: form.phone?.trim() || null,
        city: form.city.trim(),
        locality: form.locality?.trim() || null,
        latitude: form.latitude ?? undefined,
        longitude: form.longitude ?? undefined,
        last_donation_date: form.last_donation_date || null,
        discovery_consent: form.discovery_consent,
        profile_photo_url: form.profile_photo_url?.trim() || null,
        address: form.address?.trim() || null,
        preferred_contact_method: form.preferred_contact_method,
        emergency_available: form.emergency_available,
        availability_status: form.availability_status,
      }

      const savedProfile = donorProfile
        ? await updateDonorProfile(profileData)
        : await createDonorProfile(profileData)

      setDonorProfile(savedProfile)

      if (user && profileData.full_name) {
        setUser({ ...user, full_name: profileData.full_name })
      }

      setForm({
        blood_group: savedProfile.blood_group,
        full_name: savedProfile.full_name || form.full_name || '',
        phone: savedProfile.phone || '',
        city: savedProfile.city,
        locality: savedProfile.locality || '',
        latitude: savedProfile.latitude,
        longitude: savedProfile.longitude,
        last_donation_date: savedProfile.last_donation_date,
        discovery_consent: savedProfile.discovery_consent,
        profile_photo_url: savedProfile.profile_photo_url,
        address: savedProfile.address,
        preferred_contact_method: savedProfile.preferred_contact_method,
        emergency_available: savedProfile.emergency_available,
        availability_status: savedProfile.availability_status,
      })

      setProfileMessage('Your donor profile has been saved successfully.')
    } catch (err: unknown) {
      const detail =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined

      setProfileMessage(
        typeof detail === 'string'
          ? detail
          : 'Unable to save your profile. Please check your details and try again.'
      )
    } finally {
      setSaving(false)
    }
  }

  // UPDATE DONOR AVAILABILITY
  const handleAvailability = async () => {
    if (!donorProfile) return

    try {
      const updatedProfile = await updateDonorAvailability(
        !donorProfile.is_available
      )

      setDonorProfile(updatedProfile)
      setProfileMessage(
        updatedProfile.is_available
          ? 'You are now marked as AVAILABLE to donate.'
          : 'You are now marked as UNAVAILABLE.'
      )
    } catch {
      setProfileMessage('Unable to update availability. Please try again.')
    }
  }

  // SUBMIT REQUESTER BLOOD REQUEST
  const handleRequestSubmit = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault()
    setRequestSaving(true)
    setRequestMessage('')

    if (requestForm.units_required < 1 || requestForm.units_required > 20) {
      setRequestMessage('Units required must be between 1 and 20.')
      setRequestSaving(false)
      return
    }
    if (requestForm.component_types.length === 0) {
      setRequestMessage('Select at least one blood component.')
      setRequestSaving(false)
      return
    }

    try {
      const savedRequest = await createBloodRequest({
        ...requestForm,
        hospital_name: requestForm.hospital_name.trim(),
        patient_name: requestForm.patient_name?.trim() || null,
        required_date: requestForm.required_date || null,
        contact_phone: requestForm.contact_phone?.trim() || null,
        city: requestForm.city.trim(),
        locality: requestForm.locality?.trim() || null,
        notes: requestForm.notes?.trim() || null,
      })

      setRequests((previous) => [savedRequest, ...previous])

      setRequestForm({
        blood_group: 'O+',
        component_type: 'PRBC',
        component_types: ['PRBC'],
        request_classification: 'EMERGENCY',
        units_required: 1,
        hospital_name: '',
        patient_name: '',
        required_date: '',
        contact_phone: '',
        city: '',
        locality: '',
        urgency: 'normal',
        notes: '',
      })

      setRequestMessage(
        `Request #${savedRequest.id} created. ${savedRequest.eligible_donor_count ?? 0} eligible donor(s) identified; ${savedRequest.delivered_notification_count ?? 0} in-app notification(s) delivered to donor inboxes.`
      )
    } catch (err: unknown) {
      const detail =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined

      setRequestMessage(
        typeof detail === 'string'
          ? detail
          : 'Unable to submit your request. Please check your details and try again.'
      )
    } finally {
      setRequestSaving(false)
    }
  }

  const handleDonorAcceptParticipation = async (partId: number) => {
    setDonorActionLoadingId(partId)
    setDonorResponseFeedback(null)
    try {
      await acceptParticipation(partId)
      setDonorResponseFeedback({
        type: 'success',
        text: 'Request ACCEPTED! Requestor contact details have been unlocked in your Accepted Requests tab.',
      })
      setDonorTab('accepted')
      await loadDashboard()
    } catch (err: unknown) {
      const detail =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setDonorResponseFeedback({
        type: 'error',
        text: typeof detail === 'string' ? detail : 'Unable to accept this blood request.',
      })
    } finally {
      setDonorActionLoadingId(null)
    }
  }

  const handleDonorRejectParticipation = async (partId: number) => {
    if (!window.confirm('Reject this blood request? It will be moved to your Rejected history and cannot be accepted later.')) {
      return
    }
    setDonorActionLoadingId(partId)
    setDonorResponseFeedback(null)
    try {
      await rejectParticipation(partId)
      setDonorResponseFeedback({
        type: 'success',
        text: 'Request rejected. No contact details were shared.',
      })
      await loadDashboard()
    } catch (err: unknown) {
      const detail =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setDonorResponseFeedback({
        type: 'error',
        text: typeof detail === 'string' ? detail : 'Unable to reject this blood request.',
      })
    } finally {
      setDonorActionLoadingId(null)
    }
  }

  // LOADING SCREEN (Requirement 4)
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="text-center space-y-3">
          <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-red-100 border-t-red-600" />
          <p className="text-xs font-semibold text-slate-500">
            Loading your BloodLife workspace...
          </p>
        </div>
      </div>
    )
  }

  // ERROR SCREEN
  if (error || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-5">
        <div className="w-full max-w-md rounded-3xl border border-slate-100 bg-white p-8 text-center shadow-lg">
          <Activity className="mx-auto text-red-600" size={38} />

          <h1 className="mt-4 text-xl font-bold text-slate-900">
            Dashboard Unavailable
          </h1>

          <p className="mt-2 text-xs leading-5 text-slate-500">
            {error || 'We could not authenticate your account session.'}
          </p>

          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              onClick={() => void loadDashboard()}
              className="rounded-xl bg-red-600 px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-red-700"
            >
              Try Again
            </button>

            <button
              onClick={() => void handleLogout()}
              className="rounded-xl border border-slate-200 px-5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Sign In Again
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <DashboardLayout
      user={user}
      unreadCount={unreadCount}
      onNotifications={() => setIsNotifModalOpen(true)}
      onSettings={() => setIsSettingsOpen(true)}
      onLogout={() => void handleLogout()}
      onAnalytics={() => setIsAnalyticsOpen(true)}
    >
      <main className="mx-auto max-w-7xl space-y-8 py-3">
        {/* ACCOUNT APPROVAL NOTICE */}
        {user && !user.is_verified && (
          <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-2xs">
            <div className="flex items-start gap-3">
              <AlertTriangle size={20} className="text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-xs font-bold text-amber-900">
                  Awaiting Administrator Approval
                </h3>
                <p className="mt-0.5 text-[11px] text-amber-800">
                  Your account may use BloodLife after an administrator approves the registration. Mailbox ownership is not established by this approval.
                </p>
              </div>
            </div>
          </section>
        )}
        {user?.review_status === 'UNDER_ADMIN_REVIEW' && (
          <section className="rounded-2xl border border-violet-200 bg-violet-50 p-4 text-xs text-violet-900">
            Your account is under administrator review. A risk signal is not proof of fraud. Administrator approval is required before using donor or requester workflows.
          </section>
        )}

        {/* CLINICAL DEFERRAL BANNER FOR DONORS (Requirement 4 & D) */}
        {isDonor && deferralStatus && deferralStatus.days_remaining > 0 && (
          <section className="rounded-2xl border border-red-200 bg-red-50/70 p-5 shadow-2xs">
            <div className="flex items-start gap-3.5">
              <div className="rounded-xl bg-red-100 p-2 text-red-700">
                <Clock size={22} />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-red-900">
                  Post-Donation Clinical Deferral Active
                </h3>
                <p className="text-xs leading-5 text-red-800">
                  Thank you for your life-saving blood donation! In accordance with clinical deferral standards ({deferralStatus.deferral_days}-day recovery window), your availability is currently paused so your body can safely replenish red blood cells. You are not permanently restricted.
                </p>
                <div className="mt-2 flex flex-wrap gap-4 text-xs font-semibold text-red-900">
                  <span>
                    Days Remaining:{' '}
                    <strong className="text-red-700">{deferralStatus.days_remaining} days</strong>
                  </span>
                  {deferralStatus.next_eligible_date && (
                    <span>
                      Next Eligible Review Date:{' '}
                      <strong>{new Date(deferralStatus.next_eligible_date).toLocaleDateString()}</strong>
                    </span>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* WELCOME BANNER */}
        <section id={user.role === 'admin' ? 'admin-dashboard' : 'dashboard'} className="scroll-mt-24 flex flex-col justify-between gap-4 rounded-3xl bg-white p-6 shadow-sm border border-slate-100 sm:flex-row sm:items-center sm:p-8">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-red-600">
              BloodLife Community Portal
            </span>
            <h1 className="mt-1 text-2xl sm:text-3xl font-extrabold text-slate-900">
              Welcome back, {user.full_name ? user.full_name.split(' ')[0] : 'Member'}!
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              {isDonor
                ? 'Thank you for your willingness to donate blood and save lives.'
                : user.role === 'admin'
                  ? 'Review account activity, donation verification, and platform health.'
                  : 'Create blood requests, track accepted donors, and locate blood-bank directories for independent verification.'}
            </p>
          </div>

          <button
            onClick={() => void loadDashboard()}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-xs"
          >
            <RefreshCw size={14} />
            Refresh Dashboard
          </button>
        </section>

        {/* ACCOUNT INFORMATION CARDS */}
        <section id={isDonor ? 'account-summary' : user.role === 'admin' ? 'admin-profile' : 'profile'} className="scroll-mt-24 grid gap-5 md:grid-cols-3">
          <div className="rounded-2xl border border-slate-100 bg-white p-6 shadow-sm md:col-span-2">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-600">
                <UserRound size={24} />
              </div>

              <div>
                <h2 className="font-bold text-slate-900">
                  {user.full_name}
                </h2>
                <p className="mt-0.5 break-all text-xs text-slate-500">
                  {user.email}
                </p>

                <div className="mt-3 flex flex-wrap gap-2">
                  <span className="rounded-full bg-red-50 px-3 py-0.5 text-xs font-semibold capitalize text-red-700">
                    Role: {user.role}
                  </span>

                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-0.5 text-xs font-semibold text-emerald-700">
                    <ShieldCheck size={13} />
                    {user.is_active ? 'Active Account' : 'Inactive Account'}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-0.5 text-xs font-semibold ${
                      user.is_verified
                        ? 'bg-blue-50 text-blue-700'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    <CheckCircle2 size={13} />
                    {user.is_verified ? 'Email Manually Verified' : 'Email Not Independently Verified'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* NOTIFICATION STAT CARD */}
          <button
            type="button"
            onClick={() => setIsNotifModalOpen(true)}
            className="rounded-2xl bg-gradient-to-br from-red-600 to-rose-700 p-6 text-white shadow-md shadow-red-200 text-left transition hover:brightness-105"
          >
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-red-100 uppercase tracking-wider">
                Notifications
              </p>
              <Bell size={20} />
            </div>

            <p className="mt-3 text-4xl font-extrabold">
              {unreadCount}
            </p>

            <p className="mt-1 text-xs text-red-100">
              Unread match notifications (Click to view)
            </p>
          </button>
        </section>

        {/* DONOR DASHBOARD: REQUEST RESPONSES, PROFILE & HISTORY */}
        {isDonor && user?.is_active && user?.account_approval_status === 'APPROVED' && (
          <div className="space-y-8">
            {/* DONOR EMERGENCY REQUESTS & RESPONSE WORKSPACE */}
            <section id="donor-requests" className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-red-50 p-2.5 text-red-600">
                    <Bell size={22} />
                  </div>
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">
                      Emergency Blood Requests &amp; Responses
                    </h2>
                    <p className="text-xs text-slate-500">
                      Review matching requests. Accept a request to exchange contact details and coordinate donation.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setIsNotifModalOpen(true)}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <Bell size={14} className="text-red-600" />
                  Open Notifications Center ({unreadCount} unread)
                </button>
              </div>

              {/* 4 Status Tabs */}
              <div className="flex flex-wrap gap-2 border-b border-slate-100 pb-3">
                <button
                  type="button"
                  onClick={() => setDonorTab('pending')}
                  className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                    donorTab === 'pending'
                      ? 'bg-red-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Pending Requests ({pendingParticipations.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDonorTab('accepted')}
                  className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                    donorTab === 'accepted'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Accepted Requests ({acceptedParticipations.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDonorTab('rejected')}
                  className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                    donorTab === 'rejected'
                      ? 'bg-slate-700 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Rejected Requests ({rejectedParticipations.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDonorTab('completed')}
                  className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                    donorTab === 'completed'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Completed Donations ({completedParticipations.length})
                </button>
              </div>

              {donorResponseFeedback && (
                <div
                  className={`rounded-xl border p-3.5 text-xs font-semibold ${
                    donorResponseFeedback.type === 'success'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {donorResponseFeedback.text}
                </div>
              )}

              {/* TAB 1: PENDING REQUESTS */}
              {donorTab === 'pending' && (
                pendingParticipations.length > 0 ? (
                  <div className="grid gap-4 md:grid-cols-2">
                    {pendingParticipations.map((p) => {
                      const isBusy = donorActionLoadingId === p.id
                      return (
                        <div
                          key={p.id}
                          className="rounded-2xl border border-red-200 bg-red-50/30 p-5 space-y-3 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-black text-white">
                                {p.request?.blood_group || donorProfile?.blood_group || 'Blood'}
                              </span>
                              <span className="font-bold text-slate-900">
                                Request #{p.request_id}
                              </span>
                            </div>
                            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                              {p.request?.urgency || 'HIGH'} URGENCY
                            </span>
                          </div>

                          <div className="space-y-1 text-slate-700">
                            <p className="font-bold text-slate-900 flex items-center gap-1.5">
                              <Building size={14} className="text-red-500" />
                              {p.request?.hospital_name || 'Hospital Emergency'}
                            </p>
                            <p className="text-slate-600">
                              <strong>Location:</strong> {p.request?.locality ? `${p.request.locality}, ` : ''}{p.request?.city || 'City'}
                            </p>
                            {p.request?.patient_name && (
                              <p className="text-slate-600">
                                <strong>Patient:</strong> {p.request.patient_name}
                              </p>
                            )}
                            <p className="text-slate-600">
                              <strong>Requester:</strong> {p.request?.requester_name || 'Verified Requester'} · <strong>Units:</strong> {p.request?.units_required || 1}
                            </p>
                            <p className="text-slate-500">
                              <strong>Created:</strong> {new Date(p.created_at).toLocaleDateString()}
                              {p.request?.required_date ? ` · Needed by: ${p.request.required_date}` : ''}
                            </p>
                            {p.request?.notes && (
                              <p className="italic text-slate-500">
                                Note: {p.request.notes}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 rounded-lg bg-white/80 border border-slate-200/70 px-3 py-2 text-[11px] text-slate-500">
                            <Lock size={12} className="shrink-0 text-slate-400" />
                            <span>Contact details remain protected until you accept this request.</span>
                          </div>

                          <div className="flex flex-wrap gap-2 pt-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDonorAcceptParticipation(p.id)}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-red-700 disabled:opacity-60"
                            >
                              <HeartHandshake size={15} />
                              {isBusy ? 'Processing...' : 'Accept Request'}
                            </button>

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDonorRejectParticipation(p.id)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                            >
                              <ThumbsDown size={14} />
                              Reject Request
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
                    No pending blood requests awaiting your response right now.
                  </div>
                )
              )}

              {/* TAB 2: ACCEPTED REQUESTS (WITH CONTACT DETAILS EXCHANGE) */}
              {donorTab === 'accepted' && (
                acceptedParticipations.length > 0 ? (
                  <div className="grid gap-4 md:grid-cols-2">
                    {acceptedParticipations.map((p) => {
                      const reqPhone = p.requester_phone || p.request?.requester_phone
                      const reqEmail = p.requester_email || p.request?.requester_email
                      return (
                        <div
                          key={p.id}
                          className="rounded-2xl border border-emerald-200 bg-emerald-50/30 p-5 space-y-3 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-black text-white">
                                {p.request?.blood_group || donorProfile?.blood_group || 'Blood'}
                              </span>
                              <span className="font-bold text-slate-900">
                                Request #{p.request_id}
                              </span>
                            </div>
                            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                              {p.status}
                            </span>
                          </div>

                          <div className="space-y-1 text-slate-700">
                            <p className="font-bold text-slate-900">
                              {p.request?.hospital_name || p.hospital_name || 'Hospital Emergency'}
                            </p>
                            <p className="text-slate-600">
                              {p.request?.locality ? `${p.request.locality}, ` : ''}{p.request?.city || p.hospital_location || 'Local area'}
                            </p>
                            {p.request?.patient_name && (
                              <p className="text-slate-600">
                                <strong>Patient:</strong> {p.request.patient_name}
                              </p>
                            )}
                            <p className="text-slate-500">
                              <strong>Accepted:</strong> {p.accepted_at ? new Date(p.accepted_at).toLocaleString() : 'Active'}
                            </p>
                          </div>

                          {/* Contact Exchange Box */}
                          <div className="rounded-xl border border-emerald-200 bg-white p-3.5 space-y-1.5">
                            <p className="font-bold text-emerald-900 flex items-center gap-1.5">
                              <ShieldCheck size={14} className="text-emerald-600" />
                              Requestor Contact Details Unlocked
                            </p>
                            <p className="text-slate-700">
                              <strong>Coordinator:</strong> {p.request?.requester_name || 'Requester'}
                            </p>
                            <div className="flex flex-wrap gap-4 pt-1">
                              {reqPhone ? (
                                <a
                                  href={`tel:${reqPhone}`}
                                  className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline"
                                >
                                  <Phone size={13} />
                                  {reqPhone}
                                </a>
                              ) : (
                                <span className="text-slate-400">No phone number supplied</span>
                              )}
                              {reqEmail && (
                                <a
                                  href={`mailto:${reqEmail}`}
                                  className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline break-all"
                                >
                                  <Mail size={13} />
                                  {reqEmail}
                                </a>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-1">
                            <span className="text-[11px] text-slate-400">
                              {p.request?.required_date ? `Needed by ${p.request.required_date}` : `Units needed: ${p.request?.units_required || 1}`}
                            </span>
                            {p.status === 'ACCEPTED' ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedPartForReport(p)
                                  setIsReportModalOpen(true)
                                }}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 shadow-2xs"
                              >
                                <FileCheck size={14} />
                                Report Donation
                              </button>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600">
                                <Clock size={13} />
                                {p.status === 'DONATION_REPORTED'
                                  ? 'Awaiting Requester Confirmation'
                                  : p.status === 'REQUESTER_CONFIRMED'
                                    ? 'Awaiting Admin Approval'
                                    : p.status}
                              </span>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
                    You have no accepted blood requests yet.
                  </div>
                )
              )}

              {/* TAB 3: REJECTED / CLOSED REQUESTS */}
              {donorTab === 'rejected' && (
                rejectedParticipations.length > 0 ? (
                  <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 overflow-hidden text-xs">
                    {rejectedParticipations.map((p) => (
                      <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-4 bg-white">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-800">
                              Request #{p.request_id} · {p.request?.hospital_name || 'Hospital'}
                            </span>
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                              {p.request?.blood_group || donorProfile?.blood_group}
                            </span>
                          </div>
                          <p className="mt-0.5 text-slate-400">
                            {p.declined_at
                              ? `Rejected on ${new Date(p.declined_at).toLocaleString()}`
                              : `Updated on ${new Date(p.updated_at).toLocaleString()}`}
                          </p>
                        </div>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-slate-600">
                          {p.status}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
                    No rejected or closed requests in your response history.
                  </div>
                )
              )}

              {/* TAB 4: COMPLETED DONATIONS */}
              {donorTab === 'completed' && (
                completedParticipations.length > 0 ? (
                  <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 overflow-hidden text-xs">
                    {completedParticipations.map((p) => (
                      <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-4 bg-white">
                        <div>
                          <span className="font-bold text-slate-900">
                            Request #{p.request_id} · {p.hospital_name || p.request?.hospital_name}
                          </span>
                          <p className="mt-0.5 text-slate-500">
                            {p.units_donated} unit(s) · Donated on {p.donation_date || 'Verified'}
                          </p>
                        </div>
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                          <CheckCircle2 size={12} />
                          {p.status}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
                    Completed and admin-approved donations will appear here and in Donation History below.
                  </div>
                )
              )}
            </section>

            {/* DONOR PROFILE FORM */}
            <section id="profile" className="scroll-mt-24 rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-red-50 p-2.5 text-red-600">
                  <HeartHandshake size={23} />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-slate-900">
                    Donor Profile & Registration
                  </h2>
                  <p className="text-xs text-slate-500">
                    Manage your personal details, blood group, location coordinates, and donation availability.
                  </p>
                  <p className="mt-1 text-xs font-bold text-emerald-700">
                    Profile completion: {[
                      form.full_name, form.phone, form.date_of_birth, form.gender,
                      form.blood_group, form.state, form.district, form.city,
                      form.locality, form.pin_code,
                    ].filter(Boolean).length * 10}%
                  </p>
                </div>
              </div>

              <form onSubmit={handleProfileSubmit} className="mt-6 space-y-5">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.full_name || ''}
                      onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                      placeholder="Enter your full name"
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Blood Group *
                    </label>
                    <select
                      required
                      value={form.blood_group}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          blood_group: e.target.value as BloodGroup,
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    >
                      {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((group) => (
                        <option key={group} value={group}>
                          {group}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Mobile Number (Protected) *
                    </label>
                    <div className="relative">
                      <Phone className="absolute left-3 top-3 text-slate-400" size={16} />
                      <input
                        type="tel"
                        required
                        maxLength={18}
                        value={form.phone || ''}
                        onChange={(e) => setForm({ ...form, phone: e.target.value })}
                        placeholder="e.g. +91 98765 43210"
                        className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-red-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">Address</label>
                    <input value={form.address || ''} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Street and landmark" className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500" />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">Profile Photo URL</label>
                    <input type="url" value={form.profile_photo_url || ''} onChange={(e) => setForm({ ...form, profile_photo_url: e.target.value || null })} placeholder="https://approved-storage.example/photo.jpg" className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500" />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">Preferred Contact Method</label>
                    <select value={form.preferred_contact_method || ''} onChange={(e) => setForm({ ...form, preferred_contact_method: (e.target.value || null) as DonorProfileInput['preferred_contact_method'] })} className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-red-500">
                      <option value="">Select preference</option>
                      <option value="phone">Phone call</option>
                      <option value="sms">SMS</option>
                      <option value="email">Email</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-3 rounded-xl border border-slate-200 px-3.5 py-3 text-xs font-semibold text-slate-700">
                    <input type="checkbox" checked={Boolean(form.emergency_available)} onChange={(e) => setForm({ ...form, emergency_available: e.target.checked })} className="h-4 w-4 accent-red-600" />
                    Available for emergency requests
                  </label>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">Availability Status</label>
                    <select value={form.availability_status || 'AVAILABLE'} onChange={(e) => setForm({ ...form, availability_status: e.target.value as DonorProfileInput['availability_status'] })} className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-red-500">
                      <option value="AVAILABLE">Available</option>
                      <option value="TEMPORARILY_UNAVAILABLE">Temporarily Unavailable</option>
                      <option value="PERMANENTLY_UNAVAILABLE">Permanently Unavailable</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      City *
                    </label>
                    <input
                      required
                      value={form.city}
                      onChange={(e) => setForm({ ...form, city: e.target.value })}
                      placeholder="e.g. Bengaluru"
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Locality / Area
                    </label>
                    <input
                      value={form.locality || ''}
                      onChange={(e) => setForm({ ...form, locality: e.target.value })}
                      placeholder="e.g. Whitefield, Indiranagar"
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">Date of Birth</label>
                    <input type="date" value={form.date_of_birth || ''} onChange={(e) => setForm({ ...form, date_of_birth: e.target.value || null })} className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500" />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">Gender</label>
                    <select value={form.gender || ''} onChange={(e) => setForm({ ...form, gender: e.target.value || null })} className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-red-500">
                      <option value="">Select gender</option>
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                      <option value="Non-binary">Non-binary</option>
                      <option value="Prefer not to say">Prefer not to say</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">State</label>
                    <input value={form.state || ''} onChange={(e) => setForm({ ...form, state: e.target.value })} className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500" />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">District</label>
                    <input value={form.district || ''} onChange={(e) => setForm({ ...form, district: e.target.value })} className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500" />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">PIN Code</label>
                    <input value={form.pin_code || ''} onChange={(e) => setForm({ ...form, pin_code: e.target.value })} maxLength={20} className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500" />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Last Blood Donation Date
                    </label>
                    <input
                      type="date"
                      value={form.last_donation_date || ''}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          last_donation_date: e.target.value || null,
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    />
                  </div>
                </div>

                {/* GPS COORDINATE CARD */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-slate-800">
                        Donor Location Coordinates
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {form.latitude && form.longitude
                          ? `GPS Coordinates: ${form.latitude.toFixed(4)}, ${form.longitude.toFixed(4)}`
                          : 'No GPS set. BloodLife will automatically use your city center coordinates.'}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={handleCaptureLocation}
                      disabled={locCapturing}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                    >
                      <Crosshair size={15} className="text-red-600" />
                      {locCapturing ? 'Detecting GPS...' : 'Use Current Device GPS'}
                    </button>
                  </div>
                </div>

                {/* DISCOVERY CONSENT */}
                <label className="flex items-start gap-3 rounded-xl bg-slate-50 p-4 border border-slate-200/60">
                  <input
                    type="checkbox"
                    checked={Boolean(form.discovery_consent)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        discovery_consent: e.target.checked,
                      })
                    }
                    className="mt-1 h-4 w-4 accent-red-600"
                  />
                  <span className="text-xs leading-5 text-slate-600">
                    <strong>Enable Nearby Discovery Consent:</strong> I agree to allow eligible requesters to discover my profile on the map within my area. My phone number and exact street address remain strictly confidential.
                  </span>
                </label>

                {/* SAVE ACTIONS */}
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-6 py-3 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60 shadow-sm shadow-red-200"
                  >
                    <Save size={16} />
                    {saving
                      ? 'Saving Profile...'
                      : donorProfile
                        ? 'Update Donor Profile'
                        : 'Create Donor Profile'}
                  </button>

                  {donorProfile && (
                    <button
                      type="button"
                      onClick={() => void handleAvailability()}
                      className={`rounded-xl px-5 py-3 text-sm font-semibold transition ${
                        donorProfile.is_available
                          ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                          : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                      }`}
                    >
                      {donorProfile.is_available
                        ? 'Status: Available to Donate (Click to Pause)'
                        : 'Status: Unavailable (Click to Activate)'}
                    </button>
                  )}
                </div>

                {profileMessage && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-medium text-slate-700">
                    {profileMessage}
                  </div>
                )}
              </form>
            </section>

            {/* MY DONATION HISTORY & E-CERTIFICATES (Requirement E & F) */}
            <div id="my-donations" className="scroll-mt-24">
              <DonationHistory />
            </div>
          </div>
        )}

        {/* ADMIN CONSOLE: OVERVIEW, REQUEST MODERATION & VERIFICATION QUEUE */}
        {user?.role === 'admin' && (
          <AdminVerificationQueue />
        )}

        {/* REQUESTER DASHBOARD: BROADCAST & TRACKING */}
        {!isDonor && user?.role !== 'admin' && user?.is_active && user?.account_approval_status === 'APPROVED' && (
          <div className="space-y-8">
            <section id="request-blood" className="scroll-mt-24 rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-red-50 p-2.5 text-red-600">
                  <Droplets size={24} />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-slate-900">
                    Create Emergency Blood Request
                  </h2>
                  <p className="text-xs text-slate-500">
                    Submit a requirement to automatically notify compatible voluntary donors in your locality.
                  </p>
                </div>
              </div>

              <form onSubmit={handleRequestSubmit} className="mt-6 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Required Blood Group *
                    </label>
                    <select
                      required
                      value={requestForm.blood_group}
                      onChange={(e) =>
                        setRequestForm({
                          ...requestForm,
                          blood_group: e.target.value as BloodGroup,
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    >
                      {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((group) => (
                        <option key={group} value={group}>
                          {group}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Request Classification *
                    </label>
                    <select
                      required
                      value={requestForm.request_classification}
                      onChange={(e) => setRequestForm({ ...requestForm, request_classification: e.target.value as BloodRequestInput['request_classification'] })}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    >
                      <option value="EMERGENCY">Emergency / immediate need</option>
                      <option value="SCHEDULED">Scheduled / planned need</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Units Required *
                    </label>
                    <input
                      type="number"
                      required
                      min="1"
                      max="20"
                      value={requestForm.units_required}
                      onChange={(e) =>
                        setRequestForm({
                          ...requestForm,
                          units_required: Number(e.target.value),
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Hospital / Blood Center Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={requestForm.hospital_name}
                      onChange={(e) =>
                        setRequestForm({
                          ...requestForm,
                          hospital_name: e.target.value,
                        })
                      }
                      placeholder="e.g. Victoria Hospital"
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      City *
                    </label>
                    <input
                      type="text"
                      required
                      value={requestForm.city}
                      onChange={(e) =>
                        setRequestForm({
                          ...requestForm,
                          city: e.target.value,
                        })
                      }
                      placeholder="e.g. Bengaluru"
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Locality
                    </label>
                    <input
                      type="text"
                      value={requestForm.locality || ''}
                      onChange={(e) =>
                        setRequestForm({
                          ...requestForm,
                          locality: e.target.value,
                        })
                      }
                      placeholder="e.g. Shivaji Nagar"
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Urgency Level *
                    </label>
                    <select
                      required
                      value={requestForm.urgency}
                      onChange={(e) =>
                        setRequestForm({
                          ...requestForm,
                          urgency: e.target.value as RequestUrgency,
                        })
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    >
                      <option value="normal">Normal (Routine requirement)</option>
                      <option value="high">High (Needed within 12 hours)</option>
                      <option value="critical">Critical (Immediate emergency)</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Coordinator Phone (Exchanged After Accept) *
                    </label>
                    <div className="relative">
                      <Phone className="absolute left-3 top-3 text-slate-400" size={16} />
                      <input
                        type="tel"
                        required
                        maxLength={20}
                        value={requestForm.contact_phone || ''}
                        onChange={(e) =>
                          setRequestForm({
                            ...requestForm,
                            contact_phone: e.target.value,
                          })
                        }
                        placeholder="e.g. +91 98765 43210"
                        className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-red-500"
                      />
                    </div>
                  </div>

                  <fieldset className="rounded-xl border border-slate-200 p-4">
                    <legend className="px-1 text-xs font-semibold text-slate-700">Required blood component(s) *</legend>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {[
                        ['WHOLE_BLOOD', 'Whole Blood', 'Blood collected before component separation.'],
                        ['PRBC', 'Packed Red Blood Cells (PRBC)', 'Red-cell component for doctor-directed use.'],
                        ['PLATELETS', 'Platelets', 'Platelet component; selection and compatibility need clinical review.'],
                        ['PLASMA', 'Plasma (FFP)', 'Fresh frozen plasma; compatibility needs clinical review.'],
                        ['CRYOPRECIPITATE', 'Cryoprecipitate', 'Plasma-derived clotting-factor component.'],
                      ].map(([value, label, explanation]) => {
                        const selected = requestForm.component_types.includes(value as BloodRequestInput['component_type'])
                        return (
                          <label key={value} className="flex items-start gap-2 rounded-lg bg-slate-50 p-3 text-xs">
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={(event) => {
                                const component = value as BloodRequestInput['component_type']
                                const components = event.target.checked
                                  ? [...requestForm.component_types, component]
                                  : requestForm.component_types.filter((item) => item !== component)
                                setRequestForm({
                                  ...requestForm,
                                  component_types: components,
                                  component_type: components[0] ?? 'RED_BLOOD_CELLS',
                                })
                              }}
                              className="mt-0.5 accent-red-600"
                            />
                            <span><span className="font-semibold text-slate-800">{label}</span><span className="mt-1 block text-slate-500">{explanation}</span></span>
                          </label>
                        )
                      })}
                    </div>
                    <p className="mt-3 text-xs leading-5 text-amber-800">
                      Select multiple components only when requested by the treating team. Whole Blood is blood collected before component separation. The treating doctor or blood bank must confirm the clinically required component and transfusion compatibility.
                    </p>
                    {!requestForm.component_types.length && (
                      <p role="alert" className="mt-2 text-xs font-semibold text-red-700">Select at least one component.</p>
                    )}
                  </fieldset>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Patient Name (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={requestForm.patient_name || ''}
                      onChange={(e) =>
                        setRequestForm({
                          ...requestForm,
                          patient_name: e.target.value,
                        })
                      }
                      placeholder="Patient / Ward reference"
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-red-500"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Required Donation Date (Optional)
                    </label>
                    <div className="relative">
                      <Calendar className="absolute left-3 top-3 text-slate-400" size={16} />
                      <input
                        type="date"
                        value={requestForm.required_date || ''}
                        onChange={(e) =>
                          setRequestForm({
                            ...requestForm,
                            required_date: e.target.value,
                          })
                        }
                        className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-red-500"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Additional Instructions / Notes
                  </label>
                  <textarea
                    rows={2}
                    value={requestForm.notes || ''}
                    onChange={(e) =>
                      setRequestForm({
                        ...requestForm,
                        notes: e.target.value,
                      })
                    }
                    placeholder="Patient ward, contact coordinator name, replacement requirements..."
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm outline-none focus:border-red-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={requestSaving}
                  className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-6 py-3 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60 shadow-sm shadow-red-200"
                >
                  <Droplets size={16} />
                  {requestSaving ? 'Posting Request...' : 'Broadcast Emergency Blood Request'}
                </button>

                {requestMessage && (
                  <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-semibold text-slate-800">
                    {requestMessage}
                  </p>
                )}
              </form>
            </section>

            {/* REQUESTER TRACKING & VERIFICATION REVIEW (Requirement G, B, C) */}
            <div id="request-tracking" className="scroll-mt-24">
              <RequesterTracking
                requests={requests}
                onRefreshRequests={loadDashboard}
              />
            </div>
          </div>
        )}

        {/* SECTION 2: NEARBY DONOR DISCOVERY */}
        <div id="nearby-donors" className="scroll-mt-24">
          <NearbyDonorMap
            city={discoveryCity}
            requests={requests}
            onCoordinationSent={() => void loadDashboard()}
          />
        </div>

        {/* SECTION 3: NEARBY BLOOD BANKS */}
        <div id="nearby-blood-banks" className="scroll-mt-24">
          <NearbyBloodBanks city={discoveryCity} />
        </div>

        {/* SECTION 4: WBC HEALTH DASHBOARD */}
        <WBCDashboard />
        <AssistanceChatbot />

        {/* BOTTOM SUMMARY CARDS */}
        <section className="grid gap-5 md:grid-cols-2">
          <div className="rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
            <MapPin className="text-red-600" size={24} />
            <h3 className="mt-3 font-bold text-slate-900">
              Community Donor Matching
            </h3>
            <p className="mt-1.5 text-xs leading-5 text-slate-500">
              BloodLife connects consenting voluntary blood donors with people in urgent need based on compatibility and geographical proximity.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
            <Activity className="text-red-600" size={24} />
            <h3 className="mt-3 font-bold text-slate-900">
              Responsible Health Management
            </h3>
            <p className="mt-1.5 text-xs leading-5 text-slate-500">
              Track your WBC counts and laboratory health history responsibly. Always consult licensed medical clinicians for medical diagnoses.
            </p>
          </div>
        </section>
      </main>

      {/* NOTIFICATION MODAL */}
      <NotificationModal
        notifications={notifications}
        isOpen={isNotifModalOpen}
        onClose={() => setIsNotifModalOpen(false)}
        onRefresh={() => void loadDashboard()}
        onOpenReportModal={handleOpenReportModal}
      />

      {/* REPORT DONATION MODAL */}
      {selectedPartForReport && (
        <ReportDonationModal
          participation={selectedPartForReport}
          isOpen={isReportModalOpen}
          onClose={() => {
            setIsReportModalOpen(false)
            setSelectedPartForReport(null)
          }}
          onSuccess={() => void loadDashboard()}
        />
      )}

      {/* USER ONBOARDING MODAL (Requirement 19) */}
      <OnboardingModal
        isOpen={isOnboardingOpen}
        onClose={() => setIsOnboardingOpen(false)}
        userRole={user.role}
      />

      {/* PLATFORM ANALYTICS MODAL (Requirement 14) */}
      <AnalyticsModal
        isOpen={isAnalyticsOpen}
        onClose={() => setIsAnalyticsOpen(false)}
      />

      {/* ACCOUNT SETTINGS & DELETION MODAL (Requirement 18) */}
      <AccountSettingsModal
        user={user}
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onAccountDeleted={() => {
          setIsSettingsOpen(false)
          navigate('/login')
        }}
      />
    </DashboardLayout>
  )
}

export default DashboardPage
