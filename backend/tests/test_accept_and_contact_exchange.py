import sys
import uuid
from datetime import date, datetime, timezone
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

backend_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(backend_dir))

from app.main import app, create_tables, migrate_database_schema
from app.core.rate_limiter import RateLimiterMiddleware
from app.db.database import SessionLocal
from app.models.user import User

create_tables()
migrate_database_schema()


@pytest.fixture(autouse=True)
def reset_limiter():
    RateLimiterMiddleware.reset()


def register_and_login(client: TestClient, role: str, prefix: str):
    uid = uuid.uuid4().hex[:8]
    email = f"{prefix.lower()}_{uid}@example.com"
    password = "SecurePassword123!"
    reg_role = "donor" if role == "donor" else "requester"

    r = client.post("/api/auth/register", json={
        "full_name": f"{prefix} {uid}",
        "email": email,
        "password": password,
        "role": reg_role,
        "terms_accepted": True,
    })
    assert r.status_code == 201, f"Register failed: {r.text}"

    db = SessionLocal()
    u = db.query(User).filter(User.email == email).first()
    u.is_verified = True
    u.email_verification_status = "VERIFIED"
    u.email_verified_at = datetime.now(timezone.utc)
    u.account_approval_status = "APPROVED"
    u.email_admin_approved = True
    u.is_active = True
    u.review_status = "APPROVED"
    if role == "admin":
        u.role = "admin"
    db.commit()
    db.close()

    login = client.post("/api/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200, f"Login failed: {login.text}"
    data = login.json()
    return data["user"], {"Authorization": f"Bearer {data['access_token']}"}


def test_donor_accept_reject_and_contact_exchange_security():
    with TestClient(app) as client:
        donor1, d1_h = register_and_login(client, "donor", "DonorOne")
        donor2, d2_h = register_and_login(client, "donor", "DonorTwo")
        req1, r1_h = register_and_login(client, "requester", "ReqOne")
        req2, r2_h = register_and_login(client, "requester", "ReqTwo")
        admin, adm_h = register_and_login(client, "admin", "AdminOps")

        # Donor 1 & Donor 2 setup profiles in Bengaluru (O+)
        for donor_user, headers, phone in [
            (donor1, d1_h, "+919900112233"),
            (donor2, d2_h, "+919944556677"),
        ]:
            prof = client.post("/api/donors/me", headers=headers, json={
                "blood_group": "O+",
                "full_name": donor_user["full_name"],
                "phone": phone,
                "city": "Bengaluru",
                "locality": "Indiranagar",
                "latitude": 12.9784,
                "longitude": 77.6408,
                "discovery_consent": True,
                "emergency_available": True,
            })
            assert prof.status_code == 201, f"Profile creation failed: {prof.text}"

        # Requester 1 creates blood request with contact_phone, patient_name, required_date
        today_str = date.today().strftime("%Y-%m-%d")
        req_res = client.post("/api/requests", headers=r1_h, json={
            "blood_group": "O+",
            "units_required": 2,
            "hospital_name": "St. Martha's Hospital",
            "patient_name": "Arjun Kumar",
            "required_date": today_str,
            "contact_phone": "+918800776655",
            "city": "Bangalore",  # Verify city alias matching with Bengaluru
            "locality": "Indiranagar",
            "urgency": "critical",
            "notes": "Emergency ICU admission"
        })
        assert req_res.status_code == 201, f"Create request failed: {req_res.text}"
        request_id = req_res.json()["id"]

        # SECURITY: Public open requests list must scrub contact_phone from non-owners
        open_reqs_for_donor = client.get("/api/requests", headers=d2_h)
        assert open_reqs_for_donor.status_code == 200
        listed = next((x for x in open_reqs_for_donor.json() if x["id"] == request_id), None)
        assert listed is not None
        assert listed["contact_phone"] is None, "Open requests endpoint must NOT leak contact_phone"

        # Donor 1 checks notifications BEFORE accepting -> phone/email must be locked
        d1_notifs = client.get("/api/notifications", headers=d1_h)
        assert d1_notifs.status_code == 200
        match_notif = next((n for n in d1_notifs.json() if n["request_id"] == request_id), None)
        assert match_notif is not None, "Compatible donor must receive blood_request_match notification"
        assert match_notif["participation_status"] == "PENDING"
        assert match_notif["requester_phone"] is None, "Phone must remain hidden before acceptance"
        assert match_notif["requester_email"] is None, "Email must remain hidden before acceptance"
        assert match_notif["request"]["patient_name"] == "Arjun Kumar"
        assert match_notif["request"]["requester_phone"] is None
        part1_id = match_notif["participation_id"]
        assert part1_id is not None

        # Donor 2 also has a participation for the same request
        d2_notifs = client.get("/api/notifications", headers=d2_h).json()
        part2_id = next(n["participation_id"] for n in d2_notifs if n["request_id"] == request_id)

        # SECURITY: Requester cannot see donor1's phone or email BEFORE donor accepts
        pre_track = client.get(f"/api/lifecycle/requests/{request_id}/participations", headers=r1_h)
        assert pre_track.status_code == 200
        pre_p1 = next(p for p in pre_track.json() if p["id"] == part1_id)
        assert pre_p1["contact_exchange_unlocked"] is False
        assert pre_p1["donor_phone"] is None
        assert pre_p1["donor_email"] is None

        # SECURITY: Contact exchange endpoint must return 403 BEFORE acceptance
        pre_ce = client.get(f"/api/lifecycle/participations/{part1_id}/contact-exchange", headers=d1_h)
        assert pre_ce.status_code == 403

        # SECURITY: Unauthenticated access -> 401/403
        unauth_ce = client.get(f"/api/lifecycle/participations/{part1_id}/contact-exchange")
        assert unauth_ce.status_code in (401, 403)

        # Donor 1 ACCEPTS request
        acc_res = client.post(f"/api/lifecycle/participations/{part1_id}/accept", headers=d1_h)
        assert acc_res.status_code == 200, f"Accept failed: {acc_res.text}"
        acc_data = acc_res.json()
        assert acc_data["status"] == "ACCEPTED"
        assert acc_data["accepted_at"] is not None
        assert acc_data["contact_exchange_unlocked"] is True
        assert acc_data["requester_phone"] == "+918800776655"
        assert acc_data["requester_email"] == req1["email"]

        # Duplicate acceptance MUST fail with 409 Conflict
        dup_acc = client.post(f"/api/lifecycle/participations/{part1_id}/accept", headers=d1_h)
        assert dup_acc.status_code == 409

        # Accepted endpoint shows unlocked details for Donor 1
        acc_list = client.get("/api/lifecycle/participations/accepted", headers=d1_h)
        assert acc_list.status_code == 200
        assert any(p["id"] == part1_id and p["requester_phone"] == "+918800776655" for p in acc_list.json())

        # Contact exchange endpoint now succeeds for BOTH Donor 1 and Requester 1
        d1_ce = client.get(f"/api/lifecycle/participations/{part1_id}/contact-exchange", headers=d1_h)
        assert d1_ce.status_code == 200
        assert d1_ce.json()["requester_phone"] == "+918800776655"
        assert d1_ce.json()["donor_phone"] == "+919900112233"

        r1_ce = client.get(f"/api/lifecycle/participations/{part1_id}/contact-exchange", headers=r1_h)
        assert r1_ce.status_code == 200
        assert r1_ce.json()["donor_phone"] == "+919900112233"
        assert r1_ce.json()["donor_email"] == donor1["email"]

        # SECURITY: Unrelated Donor 2 and unrelated Requester 2 MUST get 403 on Donor 1's contact exchange
        assert client.get(f"/api/lifecycle/participations/{part1_id}/contact-exchange", headers=d2_h).status_code == 403
        assert client.get(f"/api/lifecycle/participations/{part1_id}/contact-exchange", headers=r2_h).status_code == 403
        assert client.get(f"/api/lifecycle/requests/{request_id}/participations", headers=r2_h).status_code == 403
        assert client.get(f"/api/requests/{request_id}", headers=r2_h).status_code == 403

        # Donor 2 ALSO acts on the same request (REJECTS) -> tests multi-donor notification upsert without IntegrityError
        rej_res = client.post(f"/api/lifecycle/participations/{part2_id}/reject", headers=d2_h)
        assert rej_res.status_code == 200, f"Reject failed: {rej_res.text}"
        rej_data = rej_res.json()
        assert rej_data["status"] == "DECLINED"
        assert rej_data["declined_at"] is not None
        assert rej_data["contact_exchange_unlocked"] is False
        assert rej_data["requester_phone"] is None

        # Donor 2 cannot subsequently accept a rejected request (409 Conflict)
        acc_after_rej = client.post(f"/api/lifecycle/participations/{part2_id}/accept", headers=d2_h)
        assert acc_after_rej.status_code == 409

        # Requester 1 tracking sees Donor 1 unlocked and Donor 2 locked
        post_track = client.get(f"/api/lifecycle/requests/{request_id}/participations", headers=r1_h)
        assert post_track.status_code == 200
        p1_track = next(p for p in post_track.json() if p["id"] == part1_id)
        p2_track = next(p for p in post_track.json() if p["id"] == part2_id)
        assert p1_track["donor_phone"] == "+919900112233"
        assert p1_track["donor_email"] == donor1["email"]
        assert p2_track["donor_phone"] is None
        assert p2_track["donor_email"] is None
        assert p2_track["contact_exchange_unlocked"] is False

        # Test cancelled request prevents pending acceptance
        RateLimiterMiddleware.reset()
        req2_res = client.post("/api/requests", headers=r2_h, json={
            "blood_group": "O+",
            "units_required": 1,
            "hospital_name": "City Care Hospital",
            "contact_phone": "+917000111222",
            "city": "Bengaluru",
            "urgency": "normal"
        })
        assert req2_res.status_code == 201
        req2_id = req2_res.json()["id"]
        d2_n2 = client.get("/api/notifications", headers=d2_h).json()
        p2_req2 = next(n["participation_id"] for n in d2_n2 if n["request_id"] == req2_id)

        # Cancel req2
        cancel_res = client.patch(f"/api/requests/{req2_id}/status", headers=r2_h, json={
            "status": "cancelled",
            "cancellation_reason": "Test request no longer required",
        })
        assert cancel_res.status_code == 200
        assert cancel_res.json()["status"] == "cancelled"

        # Accepting cancelled request must fail (409)
        acc_cancelled = client.post(f"/api/lifecycle/participations/{p2_req2}/accept", headers=d2_h)
        assert acc_cancelled.status_code == 409

        # ADMIN OVERVIEW & MODERATION TESTS
        assert client.get("/api/admin/overview", headers=d1_h).status_code == 403
        ov = client.get("/api/admin/overview", headers=adm_h)
        assert ov.status_code == 200
        assert ov.json()["total_donors"] >= 2
        assert ov.json()["total_requests"] >= 2
        assert ov.json()["accepted_participations"] >= 1

        adm_reqs = client.get("/api/admin/requests", headers=adm_h)
        assert adm_reqs.status_code == 200
        assert any(item["id"] == request_id for item in adm_reqs.json())

        # Admin moderates (cancels) request_id
        mod_res = client.patch(
            f"/api/admin/requests/{request_id}/moderate",
            headers=adm_h,
            json={"action": "cancel", "reason": "Duplicate test entry closed after verification"}
        )
        assert mod_res.status_code == 200
        assert mod_res.json()["status"] == "cancelled"
