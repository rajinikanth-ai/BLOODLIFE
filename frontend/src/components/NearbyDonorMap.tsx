import { useState, useEffect } from 'react'
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Circle,
  Popup,
} from 'react-leaflet'
import {
  MapPin,
  ShieldCheck,
  Search,
  Crosshair,
  UserCheck,
  HeartHandshake,
  AlertCircle,
  CheckCircle,
} from 'lucide-react'
import type { BloodGroup, BloodRequest, NearbyDonor } from '../services/dashboard'
import { getNearbyDonors, requestSpecificDonor } from '../services/dashboard'
import 'leaflet/dist/leaflet.css'

interface NearbyDonorMapProps {
  city: string
  requests: BloodRequest[]
  onCoordinationSent?: () => void
}

interface Coordinates {
  latitude: number
  longitude: number
}

const bloodGroups: BloodGroup[] = [
  'A+', 'A-', 'B+', 'B-',
  'AB+', 'AB-', 'O+', 'O-',
]

const radiusOptions = [5, 10, 25, 50, 100]

export default function NearbyDonorMap({ city, requests, onCoordinationSent }: NearbyDonorMapProps) {
  const [donors, setDonors] = useState<NearbyDonor[]>([])
  const [coordinates, setCoordinates] = useState<Coordinates | null>(null)
  const [searchCity, setSearchCity] = useState(city || 'Bengaluru')
  const [searchLocality, setSearchLocality] = useState('')
  const [radius, setRadius] = useState(25)
  const [bloodGroup, setBloodGroup] = useState<BloodGroup | ''>('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [searched, setSearched] = useState(false)
  const [selectedDonor, setSelectedDonor] = useState<NearbyDonor | null>(null)
  const [contactModalOpen, setContactModalOpen] = useState(false)
  const activeRequests = requests.filter((request) => request.status === 'open' || request.status === 'matched')
  const [selectedRequestId, setSelectedRequestId] = useState<number | null>(null)
  const [sendingRequest, setSendingRequest] = useState(false)
  const [coordinationFeedback, setCoordinationFeedback] = useState('')

  const [prevCity, setPrevCity] = useState(city)

  if (city && city !== prevCity) {
    setPrevCity(city)
    setSearchCity(city)
  }

  const executeSearch = async (loc?: Coordinates) => {
    const targetCity = searchCity.trim()
    if (!targetCity && !loc) {
      setError('Please enter a city or use your device location to discover donors.')
      return
    }

    setLoading(true)
    setError('')

    try {
      const params = {
        city: targetCity || undefined,
        locality: searchLocality.trim() || undefined,
        latitude: loc?.latitude ?? coordinates?.latitude,
        longitude: loc?.longitude ?? coordinates?.longitude,
        radius_km: radius,
        blood_group: bloodGroup || undefined,
      }

      const results = await getNearbyDonors(params)
      setDonors(results)
      setSearched(true)

      // Center map around first donor or searched location if coordinates were not yet set
      if (!loc && !coordinates && results.length > 0 && results[0].latitude && results[0].longitude) {
        setCoordinates({
          latitude: results[0].latitude,
          longitude: results[0].longitude,
        })
      }
    } catch (err: unknown) {
      console.error('Nearby donor search failed:', err)
      const message =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setError(
        typeof message === 'string'
          ? message
          : 'Unable to load nearby donors. Please check connection and try again.'
      )
      setDonors([])
    } finally {
      setLoading(false)
    }
  }

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      setError('Your browser does not support geolocation access.')
      return
    }

    setLoading(true)
    setError('')

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const loc = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        }
        setCoordinates(loc)
        void executeSearch(loc)
      },
      (geoError) => {
        setLoading(false)
        if (geoError.code === geoError.PERMISSION_DENIED) {
          setError('Location permission was denied. You can search by entering your city name below.')
        } else {
          setError('Could not retrieve current location. Searching using city name...')
          void executeSearch()
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 60000,
      }
    )
  }

  const handleCitySearch = (e: React.FormEvent) => {
    e.preventDefault()
    void executeSearch()
  }

  const sendCoordinationRequest = async () => {
    if (!selectedDonor || selectedRequestId === null) {
      setCoordinationFeedback('Choose an active blood request first.')
      return
    }
    setSendingRequest(true)
    setCoordinationFeedback('')
    try {
      const result = await requestSpecificDonor(selectedRequestId, selectedDonor.id)
      setCoordinationFeedback(
        result.delivery_status === 'DELIVERED'
          ? result.already_exists
            ? `This donor already has a request for this case (${result.status.toLowerCase()}). No duplicate was created; inbox delivery is confirmed.`
            : 'Request sent. Delivery to the donor’s BloodLife inbox is confirmed; phone details remain private until the donor accepts.'
          : result.delivery_status === 'SKIPPED_BY_DONOR_PREFERENCE'
            ? 'Request recorded, but notification was skipped because of the donor’s preferences. Phone details remain private.'
            : result.delivery_status === 'FAILED'
              ? 'The request is recorded, but notification delivery failed. The donor can retry it from their Notifications panel.'
              : `The request is recorded, but notification status is ${result.delivery_status}. Phone details remain private.`,
      )
      onCoordinationSent?.()
    } catch (err: unknown) {
      const message =
        typeof err === 'object' && err !== null && 'response' in err
          ? (err as { response?: { data?: { detail?: string } } }).response?.data?.detail
          : undefined
      setCoordinationFeedback(typeof message === 'string' ? message : 'Unable to send the request. Please retry.')
    } finally {
      setSendingRequest(false)
    }
  }

  // Initial auto-search on mount if city is provided
  useEffect(() => {
    if (searchCity && !searched) {
      void executeSearch()
    }
  }, [])

  const mapCenter: [number, number] = coordinates
    ? [coordinates.latitude, coordinates.longitude]
    : donors.length > 0 && donors[0].latitude && donors[0].longitude
      ? [donors[0].latitude, donors[0].longitude]
      : [12.9716, 77.5946] // Default Bengaluru

  return (
    <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      {/* Header */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <div className="rounded-xl bg-red-50 p-2 text-red-600">
              <UserCheck size={22} />
            </div>
            <h2 className="text-2xl font-bold text-slate-900">
              Nearby Donor Discovery
            </h2>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Find registered voluntary donors based on blood compatibility, location, and distance.
          </p>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
          <ShieldCheck size={14} />
          Consent-verified donors only
        </div>
      </div>

      {/* Privacy Notice Banner */}
      <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-5 text-slate-600">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 shrink-0 text-red-600" size={17} />
          <div>
            <span className="font-semibold text-slate-800">Donor Privacy Protection: </span>
            To safeguard voluntary donors from unsolicited contacts and harassment, personal phone numbers and exact residential street addresses are never publicly published. Locations on the map are generalized to approximately 1 km². Coordination occurs securely through the BloodLife request network.
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <form onSubmit={handleCitySearch} className="mt-6 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600">
              City
            </label>
            <div className="relative">
              <MapPin className="absolute left-3 top-3 text-slate-400" size={17} />
              <input
                type="text"
                value={searchCity}
                onChange={(e) => setSearchCity(e.target.value)}
                placeholder="e.g. Bengaluru, Mumbai, Delhi"
                className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600">
              Locality (Optional)
            </label>
            <input
              type="text"
              value={searchLocality}
              onChange={(e) => setSearchLocality(e.target.value)}
              placeholder="e.g. Whitefield, Koramangala"
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600">
              Blood Group
            </label>
            <select
              value={bloodGroup}
              onChange={(e) => setBloodGroup(e.target.value as BloodGroup | '')}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-red-500"
            >
              <option value="">All Blood Groups</option>
              {bloodGroups.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600">
              Search Radius
            </label>
            <select
              value={radius}
              onChange={(e) => setRadius(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-red-500"
            >
              {radiusOptions.map((opt) => (
                <option key={opt} value={opt}>
                  Within {opt} km
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-red-700 disabled:opacity-60"
          >
            <Search size={16} />
            {loading ? 'Searching...' : 'Search Donors'}
          </button>

          <button
            type="button"
            onClick={handleUseCurrentLocation}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <Crosshair size={16} className="text-red-600" />
            Use My GPS Location
          </button>
        </div>
      </form>

      {/* Error Message */}
      {error && (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">
          <AlertCircle size={18} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Search Result Count */}
      {searched && !loading && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <p className="text-sm font-medium text-slate-700">
            Found <span className="font-bold text-red-600">{donors.length}</span> eligible, consenting donor(s) within {radius} km
            {bloodGroup ? ` for blood group ${bloodGroup}` : ''}.
          </p>
        </div>
      )}

      {/* Map Section */}
      <div className="mt-4 h-[360px] w-full overflow-hidden rounded-2xl border border-slate-200 sm:h-[420px]">
        <MapContainer
          key={`${mapCenter[0]}-${mapCenter[1]}-${radius}`}
          center={mapCenter}
          zoom={coordinates ? 12 : 11}
          scrollWheelZoom
          className="h-full w-full"
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          {coordinates && (
            <>
              <Circle
                center={mapCenter}
                radius={radius * 1000}
                pathOptions={{
                  color: '#dc2626',
                  fillColor: '#ef4444',
                  fillOpacity: 0.08,
                }}
              />
              <CircleMarker
                center={mapCenter}
                radius={8}
                pathOptions={{
                  color: '#ffffff',
                  weight: 2,
                  fillColor: '#2563eb',
                  fillOpacity: 1,
                }}
              >
                <Popup>Your Search Location</Popup>
              </CircleMarker>
            </>
          )}

          {donors.map((donor) => {
            if (donor.latitude === null || donor.longitude === null) return null
            return (
              <CircleMarker
                key={donor.id}
                center={[donor.latitude, donor.longitude]}
                radius={9}
                pathOptions={{
                  color: '#ffffff',
                  weight: 2,
                  fillColor: '#dc2626',
                  fillOpacity: 0.9,
                }}
              >
                <Popup>
                  <div className="min-w-[150px] p-1">
                    <span className="inline-block rounded-md bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700">
                      {donor.blood_group} Voluntary Donor
                    </span>
                    <p className="mt-1.5 text-xs text-slate-600">
                      <strong>Location:</strong> {donor.locality || donor.city}
                    </p>
                    <p className="text-xs text-slate-600">
                      <strong>Distance:</strong> {donor.distance_km !== null ? `${donor.distance_km.toFixed(1)} km away` : 'City match'}
                    </p>
                    <p className="mt-1 text-xs text-emerald-600">
                      Available to donate
                    </p>
                  </div>
                </Popup>
              </CircleMarker>
            )
          })}
        </MapContainer>
      </div>

      {/* Map Legend */}
      <div className="mt-3 flex flex-wrap gap-5 text-xs text-slate-500">
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full bg-blue-600" />
          Search Center
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-full bg-red-600" />
          Consenting Donor (Approx. Coordinate Area)
        </span>
      </div>

      {/* DONOR LIST SECTION */}
      <div className="mt-8">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-900">
            Eligible Donors List ({donors.length})
          </h3>
          <span className="text-xs text-slate-500">
            Sorted by nearest distance
          </span>
        </div>

        {donors.length > 0 ? (
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {donors.map((donor) => (
              <div
                key={donor.id}
                className="group relative rounded-2xl border border-slate-100 bg-slate-50/70 p-5 transition hover:border-red-200 hover:bg-white hover:shadow-md"
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-600 text-lg font-black text-white shadow-sm shadow-red-200">
                      {donor.blood_group}
                    </div>
                    <div>
                      <h4 className="font-bold text-slate-900">
                        {donor.blood_group} Donor
                      </h4>
                      <p className="text-xs text-slate-500">
                        Donor ID #{donor.id}
                      </p>
                    </div>
                  </div>

                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                    <CheckCircle size={12} />
                    Available
                  </span>
                </div>
                <p className="mt-3 flex items-center gap-1 text-[11px] font-semibold">
                  <ShieldCheck size={13} className={donor.is_verified ? 'text-emerald-600' : 'text-slate-400'} />
                  <span className={donor.is_verified ? 'text-emerald-700' : 'text-slate-500'}>
                    {donor.is_verified ? 'Verified account' : 'Approved account · email not verified'}
                  </span>
                </p>

                <div className="mt-4 space-y-1.5 border-t border-slate-200/60 pt-3 text-xs text-slate-600">
                  <div className="flex items-center gap-2">
                    <MapPin size={14} className="text-slate-400" />
                    <span>
                      {donor.locality ? `${donor.locality}, ` : ''}
                      {donor.city}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 font-medium text-slate-700">
                    <span className="text-red-600">●</span>
                    <span>
                      {donor.distance_km !== null
                        ? `${donor.distance_km.toFixed(1)} km from your location`
                        : 'Within search region'}
                    </span>
                  </div>
                </div>

                <div className="mt-4 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDonor(donor)
                      setContactModalOpen(true)
                    }}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-white border border-slate-200 py-2.5 text-xs font-bold text-slate-700 transition hover:border-red-300 hover:bg-red-50 hover:text-red-700"
                  >
                    <HeartHandshake size={15} />
                    Request Coordination
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-4 rounded-2xl border border-dashed border-slate-200 p-8 text-center">
            <UserCheck className="mx-auto text-slate-400" size={36} />
            <p className="mt-3 font-semibold text-slate-800">
              No matching donors found in this radius
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Try increasing your search radius (e.g., 50 km or 100 km) or selecting &quot;All Blood Groups&quot;.
            </p>
          </div>
        )}
      </div>

      {/* Coordination Dialog / Privacy Modal */}
      {contactModalOpen && selectedDonor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-red-50 text-red-600">
                <HeartHandshake size={24} />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Donor Contact Coordination
                </h3>
                <p className="text-xs text-slate-500">
                  Donor #{selectedDonor.id} · {selectedDonor.blood_group} · {selectedDonor.locality || selectedDonor.city}
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-3 rounded-2xl bg-slate-50 p-4 text-xs leading-6 text-slate-700">
              <p className="font-semibold text-slate-900">
                Why is direct phone contact hidden?
              </p>
              <p>
                To prevent spam and protect donor safety, voluntary donors receive automated notifications through the BloodLife request network when an emergency blood request is posted.
              </p>
              <p className="font-medium text-red-700">
                How to request this donor:
              </p>
              <ol className="list-decimal space-y-1 pl-4">
                <li>Select one of your active blood requests below.</li>
                <li>BloodLife revalidates this donor’s eligibility before creating a donor-specific request.</li>
                <li>Interested donors confirm availability; contact details stay hidden until the authorized coordination stage.</li>
              </ol>
              <label className="block pt-2 font-semibold text-slate-800" htmlFor="coordination-request">Active request</label>
              <select
                id="coordination-request"
                value={selectedRequestId ?? ''}
                onChange={(event) => setSelectedRequestId(event.target.value ? Number(event.target.value) : null)}
                disabled={!activeRequests.length || sendingRequest}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="">Select a request</option>
                {activeRequests.map((request) => (
                  <option key={request.id} value={request.id}>
                    #{request.id} · {request.blood_group} · {request.hospital_name} · {request.status}
                  </option>
                ))}
              </select>
              {!activeRequests.length && <p className="text-amber-800">Create an active blood request before contacting a donor.</p>}
              {coordinationFeedback && <p role="status" className="rounded-lg bg-white p-2 text-xs">{coordinationFeedback}</p>}
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => void sendCoordinationRequest()}
                disabled={!activeRequests.length || sendingRequest}
                className="rounded-xl bg-red-600 px-5 py-2.5 text-xs font-bold text-white disabled:opacity-50"
              >
                {sendingRequest ? 'Sending…' : 'Send Request'}
              </button>
              <button
                type="button"
                onClick={() => setContactModalOpen(false)}
                className="rounded-xl border border-slate-200 px-5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
