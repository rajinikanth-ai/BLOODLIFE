import uuid
from datetime import datetime, timezone

from fastapi.testclient import TestClient

from app.core.rate_limiter import RateLimiterMiddleware
from app.db.database import SessionLocal
from app.main import app, create_tables, migrate_database_schema
from app.models.user import User
from app.models.notification import Notification
from app.core.security import hash_password


create_tables()
migrate_database_schema()


def register_approved(client: TestClient, role: str):
    suffix = uuid.uuid4().hex[:10]
    email = f"{role}_{suffix}@example.com"
    password = "SecurePassword123!"
    response = client.post("/api/auth/register", json={
        "full_name": f"{role.title()} {suffix}",
        "email": email,
        "password": password,
        "role": role,
        "terms_accepted": True,
    })
    assert response.status_code == 201, response.text

    db = SessionLocal()
    user = db.query(User).filter(User.email == email).first()
    user.account_approval_status = "APPROVED"
    user.is_active = True
    user.is_verified = True
    user.email_admin_approved = True
    user.email_verification_status = "EMAIL_VERIFIED_MANUALLY"
    user.review_status = "APPROVED"
    db.commit()
    db.close()

    login = client.post("/api/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200
    return login.json()["user"], {"Authorization": f"Bearer {login.json()['access_token']}"}


def create_donor_profile(client: TestClient, headers, name: str, latitude: float, longitude: float, emergency: bool):
    return client.post("/api/donors/me", headers=headers, json={
        "blood_group": "O+",
        "full_name": name,
        "phone": "+15551234567",
        "city": "Nearby Town",
        "locality": "Central",
        "latitude": latitude,
        "longitude": longitude,
        "discovery_consent": True,
        "emergency_available": emergency,
        "availability_status": "AVAILABLE",
    })


def create_admin(client: TestClient):
    suffix = uuid.uuid4().hex[:10]
    email = f"admin_{suffix}@example.com"
    password = "SecurePassword123!"
    db = SessionLocal()
    user = User(
        full_name=f"Admin {suffix}",
        email=email,
        hashed_password=hash_password(password),
        role="admin",
        is_active=True,
        is_verified=True,
        account_approval_status="APPROVED",
        email_admin_approved=True,
        email_verification_status="EMAIL_VERIFIED_MANUALLY",
        review_status="APPROVED",
        terms_accepted=True,
    )
    db.add(user)
    db.commit()
    db.close()
    login = client.post("/api/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200
    return login.json()["user"], {"Authorization": f"Bearer {login.json()['access_token']}"}


def test_request_matching_delivery_coordination_and_admin_details():
    RateLimiterMiddleware.reset()
    with TestClient(app) as client:
        requester, requester_headers = register_approved(client, "requester")
        eligible_donor, eligible_headers = register_approved(client, "donor")
        emergency_opt_out, opt_out_headers = register_approved(client, "donor")
        distant_donor, distant_headers = register_approved(client, "donor")
        admin, admin_headers = create_admin(client)

        assert create_donor_profile(
            client, eligible_headers, eligible_donor["full_name"], 40.7200, -74.0000, True
        ).status_code == 201
        assert create_donor_profile(
            client, opt_out_headers, emergency_opt_out["full_name"], 40.7205, -74.0005, False
        ).status_code == 201
        assert create_donor_profile(
            client, distant_headers, distant_donor["full_name"], 40.9800, -74.0000, True
        ).status_code == 201

        created = client.post("/api/requests", headers=requester_headers, json={
            "blood_group": "O+",
            "component_types": ["PRBC", "PLASMA"],
            "units_required": 2,
            "hospital_name": "BloodLife Test Hospital",
            "city": "Isolated Test City",
            "latitude": 40.7128,
            "longitude": -74.0060,
            "contact_phone": "+15557654321",
            "urgency": "critical",
        })
        assert created.status_code == 201, created.text
        request_data = created.json()
        assert request_data["component_types"] == ["PRBC", "PLASMA"]
        assert request_data["current_search_radius_km"] == 25
        assert request_data["eligible_donor_count"] == 1
        assert request_data["delivered_notification_count"] == 1

        notifications = client.get("/api/notifications", headers=eligible_headers)
        assert notifications.status_code == 200
        match_notification = next(
            item for item in notifications.json()
            if item["request_id"] == request_data["id"]
        )
        assert match_notification["delivery_channel"] == "IN_APP"
        assert match_notification["delivery_status"] == "DELIVERED"
        assert match_notification["delivered_at"] is not None
        assert match_notification["requester_phone"] is None

        db = SessionLocal()
        stored_notification = db.query(Notification).filter(
            Notification.id == match_notification["id"]
        ).first()
        stored_notification.delivery_status = "FAILED"
        stored_notification.failed_at = datetime.now(timezone.utc)
        stored_notification.failure_reason = "Transient inbox delivery failure"
        db.commit()
        db.close()
        retry = client.post(
            f"/api/notifications/{match_notification['id']}/retry",
            headers=eligible_headers,
        )
        assert retry.status_code == 200
        assert retry.json()["notification"]["delivery_status"] == "DELIVERED"
        assert retry.json()["notification"]["delivery_attempts"] == 2

        parts = client.get(
            f"/api/lifecycle/requests/{request_data['id']}/participations",
            headers=requester_headers,
        )
        assert parts.status_code == 200
        assert len(parts.json()) == 1
        participation_id = parts.json()[0]["id"]

        coordinated = client.post(
            f"/api/requests/{request_data['id']}/donors/{parts.json()[0]['donor_id']}",
            headers=requester_headers,
        )
        assert coordinated.status_code == 200
        assert coordinated.json()["already_exists"] is True
        assert coordinated.json()["participation_id"] == participation_id

        escalated = client.post(
            f"/api/requests/{request_data['id']}/escalate?radius_km=50",
            headers=requester_headers,
        )
        assert escalated.status_code == 200, escalated.text
        assert escalated.json()["current_search_radius_km"] == 50
        assert escalated.json()["eligible_donor_count"] == 2

        accepted = client.post(
            f"/api/lifecycle/participations/{participation_id}/accept",
            headers=eligible_headers,
        )
        assert accepted.status_code == 200, accepted.text
        assert accepted.json()["status"] == "ACCEPTED"

        requester_view = client.get(
            "/api/notifications",
            headers=requester_headers,
        )
        assert requester_view.status_code == 200
        assert any(
            item["notification_type"] == "donor_match_found"
            and item["delivery_status"] == "DELIVERED"
            for item in requester_view.json()
        )

        unauthorized = client.get(
            f"/api/admin/accounts/{eligible_donor['id']}",
            headers=requester_headers,
        )
        assert unauthorized.status_code == 403

        details = client.get(
            f"/api/admin/accounts/{eligible_donor['id']}",
            headers=admin_headers,
        )
        assert details.status_code == 200, details.text
        payload = details.json()
        assert payload["account"]["role"] == "donor"
        assert payload["donor_profile"]["emergency_available"] is True
        assert any(item["id"] == request_data["id"] for item in payload["blood_requests"])
        assert payload["responses"][0]["status"] == "ACCEPTED"
        assert payload["notifications"]
        assert "hashed_password" not in str(payload)
        assert "verification_token" not in str(payload)
        assert admin["role"] == "admin"


def test_request_component_validation_rejects_empty_selection():
    RateLimiterMiddleware.reset()
    with TestClient(app) as client:
        _, requester_headers = register_approved(client, "requester")
        response = client.post("/api/requests", headers=requester_headers, json={
            "blood_group": "A+",
            "component_types": [],
            "hospital_name": "Test Hospital",
            "city": "Bengaluru",
        })
        assert response.status_code == 422
