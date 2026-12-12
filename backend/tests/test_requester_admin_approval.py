import os
import sys
import uuid
from datetime import date, timedelta, datetime, timezone
from pathlib import Path
import pytest
from fastapi.testclient import TestClient

# Ensure backend root is in sys.path
backend_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(backend_dir))

from app.main import app, create_tables, migrate_database_schema
from app.core.rate_limiter import RateLimiterMiddleware
from app.db.database import SessionLocal
from app.models.user import User
from app.models.blood_request import BloodRequest
from app.models.donation_participation import DonationParticipation
from app.models.certificate import Certificate
from app.models.donation_record import DonationRecord
from app.models.donation_audit_log import DonationAuditLog

create_tables()
migrate_database_schema()

@pytest.fixture(autouse=True)
def reset_rate_limiter():
    RateLimiterMiddleware.reset()

def create_user_helper(client: TestClient, role: str, name_prefix: str = "User"):
    uid = uuid.uuid4().hex[:8]
    email = f"{name_prefix.lower()}_{uid}@example.com"
    password = "SecurePassword123!"

    # Register as requester or donor
    reg_role = "donor" if role == "donor" else "requester"
    client.post("/api/auth/register", json={
        "full_name": f"{name_prefix} {uid}",
        "email": email,
        "password": password,
        "role": reg_role,
        "terms_accepted": True,
    })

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

    # Login
    res = client.post("/api/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, f"Login failed for {email}: {res.text}"
    token = res.json()["access_token"]
    user_info = res.json()["user"]
    headers = {"Authorization": f"Bearer {token}"}
    return user_info, headers


def test_complete_two_stage_approval_and_verification():
    """
    Comprehensive test suite covering all 16 requirements of the
    Requester Confirmation (Stage 1) + Admin Approval (Stage 2) workflow.
    """
    with TestClient(app) as client:
        # Create users
        donor, donor_h = create_user_helper(client, "donor", "DonorRohan")
        requester, req_h = create_user_helper(client, "requester", "ReqSunita")
        unrelated_user, unrel_h = create_user_helper(client, "requester", "UnrelatedUser")
        admin, admin_h = create_user_helper(client, "admin", "AdminVikram")

        # Setup Donor Profile (O+, available, discovery consent)
        prof_res = client.post("/api/donors/me", headers=donor_h, json={
            "blood_group": "O+",
            "full_name": donor["full_name"],
            "phone": "+919876543210",
            "city": "Bengaluru",
            "locality": "Indiranagar",
            "latitude": 12.9716,
            "longitude": 77.5946,
            "discovery_consent": True,
            "emergency_available": True,
            "last_donation_date": None
        })
        assert prof_res.status_code in (200, 201), f"Donor profile creation failed: {prof_res.text}"

        # Requester creates emergency blood request for 2 units
        req_res = client.post("/api/requests", headers=req_h, json={
            "blood_group": "O+",
            "units_required": 2,
            "hospital_name": "Manipal Hospital HAL",
            "city": "Bengaluru",
            "locality": "Old Airport Road",
            "latitude": 12.9592,
            "longitude": 77.6568,
            "urgency": "critical",
            "notes": "Urgent ICU surgery requirement"
        })
        assert req_res.status_code == 201, f"Blood request failed: {req_res.text}"
        request_id = req_res.json()["id"]

        # Donor fetches notifications
        notifs_res = client.get("/api/notifications", headers=donor_h)
        assert notifs_res.status_code == 200
        matching_notif = next((n for n in notifs_res.json() if n["request_id"] == request_id), None)
        assert matching_notif is not None, "Donor should receive blood request notification"
        part_id = matching_notif["participation_id"]
        assert part_id is not None

        # Donor accepts participation
        accept_res = client.post(f"/api/lifecycle/participations/{part_id}/accept", headers=donor_h)
        assert accept_res.status_code == 200
        assert accept_res.json()["status"] == "ACCEPTED"

        # -----------------------------------------------------------------
        # REQUIREMENT 1: DONOR REPORTS DONATION -> DONATION_REPORTED, NO CERTIFICATE
        # -----------------------------------------------------------------
        today_str = date.today().strftime("%Y-%m-%d")
        report_res = client.post(f"/api/lifecycle/participations/{part_id}/report-donation", headers=donor_h, json={
            "donation_date": today_str,
            "hospital_name": "Manipal Hospital Blood Center",
            "hospital_location": "HAL Old Airport Road, Bengaluru",
            "units_donated": 1,
            "proof_reference": "DON-MAN-5544",
            "donor_notes": "Completed blood donation on 2nd floor"
        })
        assert report_res.status_code == 200, f"Report failed: {report_res.text}"
        rep_data = report_res.json()
        assert rep_data["status"] == "DONATION_REPORTED"
        assert rep_data["units_donated"] == 1

        # Check DB: NO Certificate must exist
        db = SessionLocal()
        cert_count = db.query(Certificate).filter(Certificate.donor_user_id == donor["id"]).count()
        db.close()
        assert cert_count == 0, "No certificate should be generated at DONATION_REPORTED stage"

        # -----------------------------------------------------------------
        # REQUIREMENT 2: REQUESTER RECEIVES NOTIFICATION OF DONATION REPORTED
        # -----------------------------------------------------------------
        req_notifs = client.get("/api/notifications", headers=req_h)
        assert req_notifs.status_code == 200
        rep_notif = next((n for n in req_notifs.json() if n["notification_type"] == "donation_reported"), None)
        assert rep_notif is not None, "Requester must receive donation_reported notification"
        assert str(request_id) in rep_notif["title"] or str(request_id) in rep_notif["message"]

        # -----------------------------------------------------------------
        # REQUIREMENT 3: DONOR CANNOT CONFIRM OWN DONATION (403 Forbidden)
        # -----------------------------------------------------------------
        self_confirm = client.post(
            f"/api/lifecycle/participations/{part_id}/requester-confirm",
            headers=donor_h,
            json={"confirmation": "CONFIRM", "confirmed_units": 1}
        )
        assert self_confirm.status_code == 403, "Donor must not be able to confirm own donation"
        assert "Security Violation" in self_confirm.json()["detail"] or "cannot confirm" in self_confirm.json()["detail"].lower()

        # -----------------------------------------------------------------
        # REQUIREMENT 4: UNRELATED USER CANNOT CONFIRM (403 Forbidden)
        # -----------------------------------------------------------------
        unrel_confirm = client.post(
            f"/api/lifecycle/participations/{part_id}/requester-confirm",
            headers=unrel_h,
            json={"confirmation": "CONFIRM", "confirmed_units": 1}
        )
        assert unrel_confirm.status_code == 403, "Unrelated user must not be able to confirm request"

        # -----------------------------------------------------------------
        # REQUIREMENT 5: ADMIN CANNOT APPROVE UNCONFIRMED DONATION (400 Bad Request)
        # -----------------------------------------------------------------
        premature_admin = client.post(
            f"/api/lifecycle/participations/{part_id}/admin-decision",
            headers=admin_h,
            json={"decision": "APPROVE", "admin_notes": "Attempting premature approval"}
        )
        assert premature_admin.status_code == 400, "Admin cannot approve before requester confirmation"
        assert "impossible without prior requester confirmation" in premature_admin.json()["detail"]

        # -----------------------------------------------------------------
        # REQUIREMENT 6: REQUESTER REJECT WORKFLOW (With Reason) & ADMIN BLOCK
        # -----------------------------------------------------------------
        # Test missing reason on reject -> 422
        bad_reject = client.post(
            f"/api/lifecycle/participations/{part_id}/requester-confirm",
            headers=req_h,
            json={"confirmation": "REJECT", "rejection_reason": ""}
        )
        assert bad_reject.status_code == 422, "Rejection requires non-empty reason"

        # Now test requester confirmation
        # -----------------------------------------------------------------
        # REQUIREMENT 7: REQUESTER CONFIRMATION (Stage 1 Success)
        # -----------------------------------------------------------------
        conf_res = client.post(
            f"/api/lifecycle/participations/{part_id}/requester-confirm",
            headers=req_h,
            json={
                "confirmation": "CONFIRM",
                "confirmed_date": today_str,
                "confirmed_units": 1,
                "notes": "Verified with hospital blood bank slip"
            }
        )
        assert conf_res.status_code == 200, f"Requester confirmation failed: {conf_res.text}"
        conf_data = conf_res.json()
        assert conf_data["status"] == "REQUESTER_CONFIRMED"
        assert conf_data["requester_confirmation_status"] == "CONFIRMED"
        assert conf_data["requester_confirmed_units"] == 1

        # Check DB: STILL NO certificate issued
        db = SessionLocal()
        cert_count_stage1 = db.query(Certificate).filter(Certificate.donor_user_id == donor["id"]).count()
        db.close()
        assert cert_count_stage1 == 0, "No certificate should exist after requester confirmation alone"

        # -----------------------------------------------------------------
        # REQUIREMENT 8: NOTIFICATIONS TO ADMINS AND DONOR UPON REQUESTER CONFIRM
        # -----------------------------------------------------------------
        admin_notifs = client.get("/api/notifications", headers=admin_h)
        assert admin_notifs.status_code == 200
        admin_req_conf_notif = next((n for n in admin_notifs.json() if n["notification_type"] == "donation_requester_confirmed"), None)
        assert admin_req_conf_notif is not None, "Admin must receive donation_requester_confirmed notification"

        donor_notifs2 = client.get("/api/notifications", headers=donor_h)
        donor_req_conf_notif = next((n for n in donor_notifs2.json() if n["notification_type"] == "donation_requester_confirmed"), None)
        assert donor_req_conf_notif is not None, "Donor must receive donation_requester_confirmed notification"

        # -----------------------------------------------------------------
        # REQUIREMENT 9: NON-ADMIN CANNOT ACCESS ADMIN QUEUE OR ADMIN DECISIONS (403)
        # -----------------------------------------------------------------
        non_admin_queue = client.get("/api/lifecycle/admin/verification-queue", headers=donor_h)
        assert non_admin_queue.status_code == 403

        non_admin_dec = client.post(
            f"/api/lifecycle/participations/{part_id}/admin-decision",
            headers=donor_h,
            json={"decision": "APPROVE", "admin_notes": "Unauthorized attempt"}
        )
        assert non_admin_dec.status_code == 403

        # -----------------------------------------------------------------
        # REQUIREMENT 10: ADMIN VERIFICATION QUEUE RETRIEVAL
        # -----------------------------------------------------------------
        queue_res = client.get("/api/lifecycle/admin/verification-queue", headers=admin_h)
        assert queue_res.status_code == 200, f"Queue retrieval failed: {queue_res.text}"
        queue_items = queue_res.json()
        item = next((q for q in queue_items if q["participation_id"] == part_id), None)
        assert item is not None, "Participation must appear in admin verification queue"
        assert item["donor_name"] == donor["full_name"]
        assert item["requester_confirmation_status"] == "CONFIRMED"
        assert item["donor_reported_units"] == 1
        assert item["requester_confirmed_units"] == 1

        # Also verify dedicated admin router endpoint /api/admin/donation-verifications
        adm_dedicated_queue = client.get("/api/admin/donation-verifications", headers=admin_h)
        assert adm_dedicated_queue.status_code == 200
        assert any(q["participation_id"] == part_id for q in adm_dedicated_queue.json())

        # -----------------------------------------------------------------
        # REQUIREMENT 11: DISCREPANCY DETECTION BLOCKS APPROVAL UNLESS RESOLVED
        # -----------------------------------------------------------------
        # Temporarily induce discrepancy in DB
        db = SessionLocal()
        p_row = db.query(DonationParticipation).filter(DonationParticipation.id == part_id).first()
        p_row.requester_confirmed_units = 3  # Mismatch: donor reported 1, requester confirmed 3
        db.commit()
        db.close()

        disc_res = client.post(
            f"/api/lifecycle/participations/{part_id}/admin-decision",
            headers=admin_h,
            json={"decision": "APPROVE", "admin_notes": "Routine approval"}
        )
        assert disc_res.status_code == 400, "Discrepancy must block approval without resolution note"
        assert "Discrepancy detected" in disc_res.json()["detail"]

        # Restore units to 1
        db = SessionLocal()
        p_row = db.query(DonationParticipation).filter(DonationParticipation.id == part_id).first()
        p_row.requester_confirmed_units = 1
        db.commit()
        db.close()

        # -----------------------------------------------------------------
        # REQUIREMENT 12: ADMIN APPROVAL GENERATES EXACTLY 1 CERTIFICATE & COMPLETES
        # -----------------------------------------------------------------
        appr_res = client.post(
            f"/api/lifecycle/participations/{part_id}/admin-decision",
            headers=admin_h,
            json={
                "decision": "APPROVE",
                "admin_notes": "Verified hospital stamp and requester confirmation matches laboratory record"
            }
        )
        assert appr_res.status_code == 200, f"Admin approval failed: {appr_res.text}"
        appr_data = appr_res.json()
        assert appr_data["status"] in ("APPROVED", "COMPLETED")
        assert appr_data["participation"]["status"] == "COMPLETED"
        assert appr_data["certificate_number"] is not None
        cert_num = appr_data["certificate_number"]

        # Verify Blood Request partial fulfillment (1 of 2 fulfilled)
        req_check = client.get(f"/api/requests/{request_id}", headers=req_h)
        assert req_check.status_code == 200
        assert req_check.json()["units_fulfilled"] == 1
        assert req_check.json()["status"] == "matched"

        # Check DB: Exactly 1 Certificate created with status ISSUED
        db = SessionLocal()
        certs = db.query(Certificate).filter(Certificate.donor_user_id == donor["id"]).all()
        assert len(certs) == 1, "Exactly one certificate must be generated upon admin approval"
        cert = certs[0]
        assert cert.status == "ISSUED"
        assert cert.certificate_number == cert_num
        assert cert.units_donated == 1
        cert_id = cert.id
        v_code = cert.verification_code
        db.close()

        # -----------------------------------------------------------------
        # REQUIREMENT 13: DONOR DOWNLOADS CERTIFICATE & UNAUTHORIZED USERS BLOCKED
        # -----------------------------------------------------------------
        # Donor downloads successfully
        dl_res = client.get(f"/api/lifecycle/certificates/{cert_id}/download", headers=donor_h)
        assert dl_res.status_code == 200
        assert dl_res.headers["content-type"] == "application/pdf"
        assert dl_res.content.startswith(b"%PDF-")
        assert len(dl_res.content) > 500

        # Unrelated user cannot download donor's certificate (403)
        unauth_dl = client.get(f"/api/lifecycle/certificates/{cert_id}/download", headers=unrel_h)
        assert unauth_dl.status_code == 403

        # Stateless cloud fallback: delete local PDF cache and confirm /download regenerates from DB
        db = SessionLocal()
        c_row = db.query(Certificate).filter(Certificate.id == cert_id).first()
        if c_row and c_row.pdf_path and os.path.exists(c_row.pdf_path):
            os.remove(c_row.pdf_path)
        db.close()

        stateless_dl = client.get(f"/api/lifecycle/certificates/{cert_id}/download", headers=donor_h)
        assert stateless_dl.status_code == 200
        assert stateless_dl.headers["content-type"] == "application/pdf"
        assert stateless_dl.content.startswith(b"%PDF-")
        assert len(stateless_dl.content) > 500

        # Health endpoint verifies DB connectivity
        health_res = client.get("/api/health")
        assert health_res.status_code == 200
        assert health_res.json()["ok"] is True
        assert health_res.json()["database"] == "connected"

        # -----------------------------------------------------------------
        # REQUIREMENT 14: PUBLIC VERIFICATION ENDPOINT
        # -----------------------------------------------------------------
        pub_verify = client.get(f"/api/lifecycle/certificates/public-verify/{v_code}")
        assert pub_verify.status_code == 200
        pub_data = pub_verify.json()
        assert pub_data["is_valid"] is True
        assert pub_data["status"] == "ISSUED"
        assert pub_data["donor_name"] == donor["full_name"]
        assert "verification_code" not in pub_data
        assert "revocation_reason" not in pub_data
        assert pub_data["units_donated"] == 1
        assert "phone" not in pub_data, "Donor private phone must never be exposed"
        assert "coordinates" not in pub_data, "Exact residential coordinates must never be exposed"

        # -----------------------------------------------------------------
        # REQUIREMENT 15: ADMIN REVOKES CERTIFICATE & FRAUD PROTECTION
        # -----------------------------------------------------------------
        revoke_res = client.post(
            f"/api/lifecycle/certificates/{cert_id}/revoke",
            headers=admin_h,
            json={"revocation_reason": "Suspected fraudulent laboratory slip"}
        )
        assert revoke_res.status_code == 200, f"Revoke failed: {revoke_res.text}"
        assert revoke_res.json()["status"] == "REVOKED"

        # After revocation: donor download is forbidden (403)
        revoked_dl = client.get(f"/api/lifecycle/certificates/{cert_id}/download", headers=donor_h)
        assert revoked_dl.status_code == 403
        assert "revoked" in revoked_dl.json()["detail"].lower()

        # Public verification displays REVOKED and is_valid is False
        pub_revoked = client.get(f"/api/lifecycle/certificates/public-verify/{v_code}")
        assert pub_revoked.status_code == 200
        pub_rev_data = pub_revoked.json()
        assert pub_rev_data["is_valid"] is False
        assert pub_rev_data["status"] == "REVOKED"
        assert "revocation_reason" not in pub_rev_data

        # -----------------------------------------------------------------
        # REQUIREMENT 16: CHRONOLOGICAL AUDIT TRAIL INTEGRITY
        # -----------------------------------------------------------------
        audit_res = client.get(f"/api/lifecycle/participations/{part_id}/audit-trail", headers=donor_h)
        assert audit_res.status_code == 200, f"Audit trail failed: {audit_res.text}"
        audit_trail = audit_res.json()
        actions = [a["action"] for a in audit_trail]

        assert "DONATION_REPORTED" in actions
        assert "REQUESTER_CONFIRMED" in actions
        assert "ADMIN_APPROVED" in actions
        assert "CERTIFICATE_ISSUED" in actions
        assert "CERTIFICATE_REVOKED" in actions

        # Check audit trail details for admin approval
        admin_entry = next(a for a in audit_trail if a["action"] == "ADMIN_APPROVED")
        assert admin_entry["performed_by_name"] == admin["full_name"]
        assert admin_entry["performed_by_role"] == "admin"
        assert admin_entry["decision"] == "APPROVE"
        assert admin_entry["previous_status"] == "REQUESTER_CONFIRMED"
        assert admin_entry["updated_status"] == "COMPLETED"


def test_clarification_and_rejection_flows():
    """
    Test the secondary flows:
    1. Admin requests clarification -> CLARIFICATION_REQUIRED status.
    2. Requester rejects reported donation -> REQUESTER_REJECTED status, admin cannot approve.
    """
    with TestClient(app) as client:
        donor, donor_h = create_user_helper(client, "donor", "DonorDeepak")
        requester, req_h = create_user_helper(client, "requester", "ReqPriya")
        admin, admin_h = create_user_helper(client, "admin", "AdminSuresh")

        # Donor profile
        client.post("/api/donors/me", headers=donor_h, json={
            "blood_group": "B+",
            "full_name": donor["full_name"],
            "phone": "+919123456789",
            "city": "Bengaluru",
            "locality": "Koramangala",
            "latitude": 12.9352,
            "longitude": 77.6245,
            "discovery_consent": True,
            "emergency_available": True,
        })

        # Request
        req_res = client.post("/api/requests", headers=req_h, json={
            "blood_group": "B+",
            "units_required": 1,
            "hospital_name": "St. John's Medical College",
            "city": "Bengaluru",
            "locality": "Koramangala",
            "latitude": 12.9340,
            "longitude": 77.6189,
            "urgency": "high",
            "notes": "Emergency surgery"
        })
        request_id = req_res.json()["id"]

        # Donor accepts
        notifs = client.get("/api/notifications", headers=donor_h).json()
        matching_notif = next(n for n in notifs if n["request_id"] == request_id)
        part_id = matching_notif["participation_id"]
        client.post(f"/api/lifecycle/participations/{part_id}/accept", headers=donor_h)

        # Donor reports
        client.post(f"/api/lifecycle/participations/{part_id}/report-donation", headers=donor_h, json={
            "donation_date": date.today().strftime("%Y-%m-%d"),
            "hospital_name": "St. John's Blood Bank",
            "hospital_location": "Koramangala, Bengaluru",
            "units_donated": 1,
            "proof_reference": "DON-STJ-1122"
        })

        # Requester confirms
        client.post(f"/api/lifecycle/participations/{part_id}/requester-confirm", headers=req_h, json={
            "confirmation": "CONFIRM",
            "confirmed_units": 1
        })

        # Admin requests clarification
        clarify_res = client.post(
            f"/api/lifecycle/participations/{part_id}/admin-decision",
            headers=admin_h,
            json={
                "decision": "REQUEST_CLARIFICATION",
                "admin_notes": "Please provide clearer scan of hospital donation slip"
            }
        )
        assert clarify_res.status_code == 200
        assert clarify_res.json()["status"] == "CLARIFICATION_REQUIRED"

        # Check donor received clarification notification
        donor_notifs = client.get("/api/notifications", headers=donor_h).json()
        assert any(n["notification_type"] == "admin_clarification_requested" for n in donor_notifs)

        # Now test Requester Rejection Flow on another participation
        RateLimiterMiddleware.reset()
        # Requester creates another request
        req_res2 = client.post("/api/requests", headers=req_h, json={
            "blood_group": "B+",
            "units_required": 1,
            "hospital_name": "Apollo Hospital",
            "city": "Bengaluru",
            "locality": "Bannerghatta",
            "latitude": 12.8950,
            "longitude": 77.5980,
            "urgency": "normal",
            "notes": "Scheduled transfusion"
        })
        assert req_res2.status_code == 201, f"Blood request 2 failed: {req_res2.text}"
        request_id2 = req_res2.json()["id"]

        notifs2 = client.get("/api/notifications", headers=donor_h).json()
        matching_notif2 = next(n for n in notifs2 if n["request_id"] == request_id2)
        part_id2 = matching_notif2["participation_id"]
        client.post(f"/api/lifecycle/participations/{part_id2}/accept", headers=donor_h)

        client.post(f"/api/lifecycle/participations/{part_id2}/report-donation", headers=donor_h, json={
            "donation_date": date.today().strftime("%Y-%m-%d"),
            "hospital_name": "Apollo Hospital Blood Bank",
            "hospital_location": "Bannerghatta, Bengaluru",
            "units_donated": 1
        })

        # Requester REJECTS donation with reason
        rej_res = client.post(
            f"/api/lifecycle/participations/{part_id2}/requester-confirm",
            headers=req_h,
            json={
                "confirmation": "REJECT",
                "rejection_reason": "Donor did not show up at the blood bank; patient received units from family."
            }
        )
        assert rej_res.status_code == 200
        assert rej_res.json()["status"] == "REQUESTER_REJECTED"
        assert rej_res.json()["requester_confirmation_status"] == "REJECTED"

        # Admin cannot approve rejected donation
        adm_appr_rej = client.post(
            f"/api/lifecycle/participations/{part_id2}/admin-decision",
            headers=admin_h,
            json={"decision": "APPROVE", "admin_notes": "Attempting approval on rejected donation"}
        )
        assert adm_appr_rej.status_code == 400
        assert "Current requester status: REJECTED" in adm_appr_rej.json()["detail"]
