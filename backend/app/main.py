import logging
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text, inspect

from app.core.config import settings
from app.db.database import create_tables, SessionLocal, engine

from app.api.auth import router as auth_router
from app.api.donors import router as donors_router
from app.api.blood_requests import router as requests_router
from app.api.notifications import router as notifications_router
from app.api.blood_banks import router as blood_banks_router
from app.api.wbc import router as wbc_router
from app.api.lifecycle import router as lifecycle_router
from app.api.analytics import router as analytics_router
from app.api.admin import router as admin_router
from app.api.reports import router as reports_router

from app.core.rate_limiter import RateLimiterMiddleware
from app.core.logging_middleware import StructuredLoggingMiddleware

from app.models.donor_profile import DonorProfile
from app.services.location_service import geocode_location
from app.services.lifecycle_service import get_or_create_deferral_policy

logger = logging.getLogger(__name__)
_initialized = False


def startup_event():
    global _initialized
    settings.validate_production_security()
    if engine is not None:
        create_tables()
        migrate_database_schema()
        heal_existing_donor_coordinates()
    _initialized = True


@asynccontextmanager
async def lifespan(_app: FastAPI):
    startup_event()
    yield


app = FastAPI(
    title="BloodLife API",
    description="Community Blood Donor Registry, Emergency Request System, Donation Lifecycle, and Health Platform",
    version="1.0.0",
    lifespan=lifespan
)

raw_frontend_urls = [u.strip().rstrip("/") for u in (settings.FRONTEND_URL or "").split(",") if u.strip()]
raw_extra_origins = [u.strip().rstrip("/") for u in (settings.ALLOWED_ORIGINS or "").split(",") if u.strip()]
allowed_origins = list(dict.fromkeys([
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://blood-life-46dn.vercel.app",
    *raw_frontend_urls,
    *raw_extra_origins,
]))

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=r"^https://blood-life-46dn(?:-[a-z0-9-]+)?\.vercel\.app$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.add_middleware(RateLimiterMiddleware)
app.add_middleware(StructuredLoggingMiddleware)

# Register API routes
app.include_router(auth_router)
app.include_router(donors_router)
app.include_router(requests_router)
app.include_router(notifications_router)
app.include_router(blood_banks_router)
app.include_router(wbc_router)
app.include_router(lifecycle_router)
app.include_router(analytics_router)
app.include_router(admin_router)
app.include_router(reports_router)


def migrate_database_schema():
    """Safely apply non-destructive column additions for SQLite and PostgreSQL databases."""
    if engine is None:
        return
    dialect = engine.dialect.name
    try:
        if dialect != "sqlite":
            # PostgreSQL / Neon safe idempotent column additions
            insp = inspect(engine)
            with engine.connect() as conn:
                if insp.has_table("blood_requests"):
                    br_cols = {c["name"] for c in insp.get_columns("blood_requests")}
                    if "units_fulfilled" not in br_cols:
                        conn.execute(text("ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS units_fulfilled INTEGER NOT NULL DEFAULT 0"))
                    if "patient_name" not in br_cols:
                        conn.execute(text("ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS patient_name VARCHAR(120)"))
                    if "required_date" not in br_cols:
                        conn.execute(text("ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS required_date DATE"))
                    if "contact_phone" not in br_cols:
                        conn.execute(text("ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS contact_phone VARCHAR(30)"))
                    if "component_type" not in br_cols:
                        conn.execute(text("ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS component_type VARCHAR(30) NOT NULL DEFAULT 'RED_BLOOD_CELLS'"))
                    if "component_types_csv" not in br_cols:
                        conn.execute(text("ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS component_types_csv VARCHAR(200) NOT NULL DEFAULT 'RED_BLOOD_CELLS'"))
                    if "current_search_radius_km" not in br_cols:
                        conn.execute(text("ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS current_search_radius_km INTEGER NOT NULL DEFAULT 25"))
                    if "request_classification" not in br_cols:
                        conn.execute(text("ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS request_classification VARCHAR(20) NOT NULL DEFAULT 'EMERGENCY'"))
                    if "expires_at" not in br_cols:
                        conn.execute(text("ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ"))
                    if "cancellation_reason" not in br_cols:
                        conn.execute(text("ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS cancellation_reason VARCHAR(500)"))
                    if "cancellation_reason" not in br_cols:
                        conn.execute(text("ALTER TABLE blood_requests ADD COLUMN IF NOT EXISTS cancellation_reason VARCHAR(500)"))
                if insp.has_table("users"):
                    u_cols = {c["name"] for c in insp.get_columns("users")}
                    for col_def in [
                        ("is_verified", "BOOLEAN NOT NULL DEFAULT FALSE"),
                        ("account_approval_status", "VARCHAR(30) NOT NULL DEFAULT 'PENDING'"),
                        ("email_admin_approved", "BOOLEAN NOT NULL DEFAULT FALSE"),
                        ("terms_accepted", "BOOLEAN NOT NULL DEFAULT FALSE"),
                        ("terms_accepted_at", "TIMESTAMPTZ"),
                        ("terms_version", "VARCHAR(30)"),
                        ("phone", "VARCHAR(20)"),
                        ("date_of_birth", "DATE"),
                        ("gender", "VARCHAR(30)"),
                        ("state", "VARCHAR(100)"),
                        ("district", "VARCHAR(100)"),
                        ("city", "VARCHAR(100)"),
                        ("pin_code", "VARCHAR(20)"),
                        ("registration_ip", "VARCHAR(64)"),
                        ("failed_login_attempts", "INTEGER NOT NULL DEFAULT 0"),
                        ("last_failed_login_at", "TIMESTAMPTZ"),
                        ("email_verification_status", "VARCHAR(30) NOT NULL DEFAULT 'PENDING_VERIFICATION'"),
                        ("email_verified_at", "TIMESTAMPTZ"),
                        ("email_review_method", "VARCHAR(100)"),
                        ("email_reviewed_at", "TIMESTAMPTZ"),
                        ("email_reviewed_by", "INTEGER"),
                        ("email_review_note", "TEXT"),
                        ("registration_reference", "VARCHAR(40)"),
                        ("profile_completion_status", "VARCHAR(30) NOT NULL DEFAULT 'INCOMPLETE'"),
                        ("account_information_request", "TEXT"),
                        ("account_information_submitted_at", "TIMESTAMPTZ"),
                        ("verification_token", "VARCHAR(255)"),
                        ("verification_token_expires_at", "TIMESTAMPTZ"),
                        ("verification_sent_at", "TIMESTAMPTZ"),
                        ("verification_resend_count", "INTEGER NOT NULL DEFAULT 0"),
                        ("verification_resend_window_started_at", "TIMESTAMPTZ"),
                        ("verification_failed_attempts", "INTEGER NOT NULL DEFAULT 0"),
                        ("last_verification_attempt", "TIMESTAMPTZ"),
                        ("registration_fingerprint", "VARCHAR(64)"),
                        ("email_domain_configured", "BOOLEAN"),
                        ("risk_score", "INTEGER NOT NULL DEFAULT 0"),
                        ("risk_level", "VARCHAR(30) NOT NULL DEFAULT 'LOW_RISK'"),
                        ("risk_signals", "TEXT"),
                        ("review_status", "VARCHAR(30) NOT NULL DEFAULT 'NOT_REQUIRED'"),
                        ("flagged_reason", "TEXT"),
                        ("confirmed_policy_violations", "INTEGER NOT NULL DEFAULT 0"),
                        ("fraudulent_request_count", "INTEGER NOT NULL DEFAULT 0"),
                        ("account_reviewed_at", "TIMESTAMPTZ"),
                        ("reset_token", "VARCHAR(255)"),
                        ("reset_token_expires_at", "TIMESTAMPTZ"),
                        ("notification_account_updates", "BOOLEAN NOT NULL DEFAULT TRUE"),
                        ("notification_request_updates", "BOOLEAN NOT NULL DEFAULT TRUE"),
                        ("notification_match_updates", "BOOLEAN NOT NULL DEFAULT TRUE"),
                    ]:
                        if col_def[0] not in u_cols:
                            conn.execute(text(f"ALTER TABLE users ADD COLUMN IF NOT EXISTS {col_def[0]} {col_def[1]}"))
                    conn.execute(text(
                        "UPDATE users SET email_verification_status = 'VERIFIED' "
                        "WHERE is_verified = TRUE AND email_verification_status = 'PENDING_VERIFICATION'"
                    ))
                    conn.execute(text(
                        "UPDATE users SET email_verified_at = created_at "
                        "WHERE is_verified = TRUE AND email_verified_at IS NULL"
                    ))
                    conn.execute(text(
                        "UPDATE users SET account_approval_status = 'APPROVED', "
                        "email_admin_approved = TRUE "
                        "WHERE role = 'admin' OR (is_active = TRUE AND "
                        "(is_verified = TRUE OR review_status = 'APPROVED'))"
                    ))
                    conn.execute(text(
                        "UPDATE users SET account_approval_status = 'REJECTED' "
                        "WHERE review_status = 'REJECTED'"
                    ))
                    conn.execute(text(
                        "UPDATE users SET account_approval_status = 'SUSPENDED', is_active = FALSE "
                        "WHERE review_status = 'SUSPENDED'"
                    ))
                    conn.execute(text(
                        "UPDATE users SET registration_reference = 'BL-LEGACY-' || id "
                        "WHERE registration_reference IS NULL"
                    ))
                    conn.execute(text(
                        "UPDATE users SET email_verification_status = 'NOT_REVIEWED' "
                        "WHERE email_verification_status IN ('PENDING_VERIFICATION', 'ADMIN_APPROVAL_REQUIRED')"
                    ))
                    conn.execute(text(
                        "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_registration_reference "
                        "ON users (registration_reference)"
                    ))
                    if insp.has_table("notifications"):
                        n_cols = {c["name"] for c in insp.get_columns("notifications")}
                        for col_name, col_type in [
                            ("delivery_channel", "VARCHAR(20) NOT NULL DEFAULT 'IN_APP'"),
                            ("delivery_status", "VARCHAR(20) NOT NULL DEFAULT 'DELIVERED'"),
                            ("delivery_attempts", "INTEGER NOT NULL DEFAULT 1"),
                            ("sent_at", "TIMESTAMPTZ"),
                            ("delivered_at", "TIMESTAMPTZ"),
                            ("failed_at", "TIMESTAMPTZ"),
                            ("failure_reason", "TEXT"),
                        ]:
                            if col_name not in n_cols:
                                conn.execute(text(
                                    f"ALTER TABLE notifications ADD COLUMN IF NOT EXISTS {col_name} {col_type}"
                                ))
                        conn.execute(text(
                            "UPDATE notifications SET delivered_at = created_at "
                            "WHERE delivery_status = 'DELIVERED' AND delivered_at IS NULL"
                        ))
                        conn.execute(text(
                            "UPDATE notifications SET sent_at = created_at "
                            "WHERE delivery_status = 'DELIVERED' AND sent_at IS NULL"
                        ))
                        conn.execute(text(
                            "ALTER TABLE notifications ALTER COLUMN request_id DROP NOT NULL"
                        ))
                    conn.execute(text(
                        "CREATE INDEX IF NOT EXISTS ix_users_registration_fingerprint "
                        "ON users (registration_fingerprint)"
                    ))
                if insp.has_table("donor_profiles"):
                    dp_cols = {c["name"] for c in insp.get_columns("donor_profiles")}
                    for col_name, col_type in [
                        ("date_of_birth", "DATE"),
                        ("gender", "VARCHAR(30)"),
                        ("state", "VARCHAR(100)"),
                        ("district", "VARCHAR(100)"),
                        ("pin_code", "VARCHAR(20)"),
                        ("profile_photo_url", "VARCHAR(500)"),
                        ("address", "VARCHAR(300)"),
                        ("availability_status", "VARCHAR(30) NOT NULL DEFAULT 'AVAILABLE'"),
                        ("preferred_contact_method", "VARCHAR(20)"),
                        ("emergency_available", "BOOLEAN NOT NULL DEFAULT FALSE"),
                    ]:
                        if col_name not in dp_cols:
                            conn.execute(text(
                                f"ALTER TABLE donor_profiles ADD COLUMN IF NOT EXISTS {col_name} {col_type}"
                            ))
                if insp.has_table("donation_participations"):
                    p_cols = {c["name"] for c in insp.get_columns("donation_participations")}
                    for col_name, col_type in [
                        ("requester_user_id", "INTEGER"),
                        ("requester_confirmation_status", "VARCHAR(30)"),
                        ("requester_confirmed_at", "TIMESTAMPTZ"),
                        ("requester_confirmed_date", "DATE"),
                        ("requester_confirmed_units", "INTEGER"),
                        ("requester_rejection_reason", "VARCHAR(500)"),
                        ("requester_notes", "VARCHAR(500)"),
                        ("admin_user_id", "INTEGER"),
                        ("admin_decision", "VARCHAR(30)"),
                        ("admin_decision_at", "TIMESTAMPTZ"),
                        ("admin_notes", "VARCHAR(500)"),
                        ("clarification_requested_at", "TIMESTAMPTZ"),
                        ("clarification_notes", "VARCHAR(500)"),
                        ("expired_at", "TIMESTAMPTZ"),
                    ]:
                        if col_name not in p_cols:
                            conn.execute(text(f"ALTER TABLE donation_participations ADD COLUMN IF NOT EXISTS {col_name} {col_type}"))
                    conn.execute(text(
                        "ALTER TABLE donation_participations DROP CONSTRAINT IF EXISTS check_participation_status"
                    ))
                    conn.execute(text(
                        "ALTER TABLE donation_participations ADD CONSTRAINT check_participation_status "
                        "CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'DONATION_REPORTED', "
                        "'REQUESTER_CONFIRMED', 'REQUESTER_REJECTED', 'VERIFICATION_PENDING', "
                        "'ADMIN_APPROVED', 'ADMIN_REJECTED', 'CLARIFICATION_REQUIRED', 'COMPLETED', "
                        "'CANCELLED', 'EXPIRED', 'CERTIFICATE_ISSUED', 'CERTIFICATE_REVOKED'))"
                    ))
                if insp.has_table("certificates"):
                    c_cols = {c["name"] for c in insp.get_columns("certificates")}
                    for col_name, col_type in [
                        ("status", "VARCHAR(20) NOT NULL DEFAULT 'ISSUED'"),
                        ("units_donated", "INTEGER NOT NULL DEFAULT 1"),
                        ("revoked_at", "TIMESTAMPTZ"),
                        ("revoked_by_user_id", "INTEGER"),
                        ("revocation_reason", "VARCHAR(500)"),
                    ]:
                        if col_name not in c_cols:
                            conn.execute(text(f"ALTER TABLE certificates ADD COLUMN IF NOT EXISTS {col_name} {col_type}"))
                conn.commit()
            return

        with engine.connect() as conn:
            # Blood requests: units_fulfilled, patient_name, required_date, contact_phone
            res = conn.execute(text("PRAGMA table_info(blood_requests)")).fetchall()
            cols = [r[1] for r in res]
            if "units_fulfilled" not in cols:
                conn.execute(text("ALTER TABLE blood_requests ADD COLUMN units_fulfilled INTEGER NOT NULL DEFAULT 0"))
            if "patient_name" not in cols:
                conn.execute(text("ALTER TABLE blood_requests ADD COLUMN patient_name VARCHAR(120)"))
            if "required_date" not in cols:
                conn.execute(text("ALTER TABLE blood_requests ADD COLUMN required_date DATE"))
            if "contact_phone" not in cols:
                conn.execute(text("ALTER TABLE blood_requests ADD COLUMN contact_phone VARCHAR(30)"))
            if "cancellation_reason" not in cols:
                conn.execute(text("ALTER TABLE blood_requests ADD COLUMN cancellation_reason VARCHAR(500)"))
            if "component_type" not in cols:
                conn.execute(text("ALTER TABLE blood_requests ADD COLUMN component_type VARCHAR(30) NOT NULL DEFAULT 'RED_BLOOD_CELLS'"))
            if "component_types_csv" not in cols:
                conn.execute(text("ALTER TABLE blood_requests ADD COLUMN component_types_csv VARCHAR(200) NOT NULL DEFAULT 'RED_BLOOD_CELLS'"))
            if "current_search_radius_km" not in cols:
                conn.execute(text("ALTER TABLE blood_requests ADD COLUMN current_search_radius_km INTEGER NOT NULL DEFAULT 25"))
            if "request_classification" not in cols:
                conn.execute(text("ALTER TABLE blood_requests ADD COLUMN request_classification VARCHAR(20) NOT NULL DEFAULT 'EMERGENCY'"))
            if "expires_at" not in cols:
                conn.execute(text("ALTER TABLE blood_requests ADD COLUMN expires_at DATETIME"))
            # Users table: is_verified, verification_token, reset_token, reset_token_expires_at
            res_user = conn.execute(text("PRAGMA table_info(users)")).fetchall()
            user_cols = [r[1] for r in res_user]
            if "is_verified" not in user_cols:
                conn.execute(text("ALTER TABLE users ADD COLUMN is_verified BOOLEAN NOT NULL DEFAULT 0"))
            user_migrations = [
                ("account_approval_status", "VARCHAR(30) NOT NULL DEFAULT 'PENDING'"),
                ("email_admin_approved", "BOOLEAN NOT NULL DEFAULT 0"),
                ("terms_accepted", "BOOLEAN NOT NULL DEFAULT 0"),
                ("terms_accepted_at", "DATETIME"),
                ("terms_version", "VARCHAR(30)"),
                ("phone", "VARCHAR(20)"),
                ("date_of_birth", "DATE"),
                ("gender", "VARCHAR(30)"),
                ("state", "VARCHAR(100)"),
                ("district", "VARCHAR(100)"),
                ("city", "VARCHAR(100)"),
                ("pin_code", "VARCHAR(20)"),
                ("registration_ip", "VARCHAR(64)"),
                ("failed_login_attempts", "INTEGER NOT NULL DEFAULT 0"),
                ("last_failed_login_at", "DATETIME"),
                ("email_verification_status", "VARCHAR(30) NOT NULL DEFAULT 'PENDING_VERIFICATION'"),
                ("email_verified_at", "DATETIME"),
                ("email_review_method", "VARCHAR(100)"),
                ("email_reviewed_at", "DATETIME"),
                ("email_reviewed_by", "INTEGER"),
                ("email_review_note", "TEXT"),
                ("registration_reference", "VARCHAR(40)"),
                ("profile_completion_status", "VARCHAR(30) NOT NULL DEFAULT 'INCOMPLETE'"),
                ("account_information_request", "TEXT"),
                ("account_information_submitted_at", "DATETIME"),
                ("verification_resend_count", "INTEGER NOT NULL DEFAULT 0"),
                ("verification_resend_window_started_at", "DATETIME"),
                ("verification_failed_attempts", "INTEGER NOT NULL DEFAULT 0"),
                ("last_verification_attempt", "DATETIME"),
                ("registration_fingerprint", "VARCHAR(64)"),
                ("email_domain_configured", "BOOLEAN"),
                ("risk_score", "INTEGER NOT NULL DEFAULT 0"),
                ("risk_level", "VARCHAR(30) NOT NULL DEFAULT 'LOW_RISK'"),
                ("risk_signals", "TEXT"),
                ("review_status", "VARCHAR(30) NOT NULL DEFAULT 'NOT_REQUIRED'"),
                ("flagged_reason", "TEXT"),
                ("confirmed_policy_violations", "INTEGER NOT NULL DEFAULT 0"),
                ("fraudulent_request_count", "INTEGER NOT NULL DEFAULT 0"),
                ("account_reviewed_at", "DATETIME"),
                ("notification_account_updates", "BOOLEAN NOT NULL DEFAULT 1"),
                ("notification_request_updates", "BOOLEAN NOT NULL DEFAULT 1"),
                ("notification_match_updates", "BOOLEAN NOT NULL DEFAULT 1"),
            ]
            for col_name, col_type in user_migrations:
                if col_name not in user_cols:
                    conn.execute(text(f"ALTER TABLE users ADD COLUMN {col_name} {col_type}"))
            conn.execute(text(
                "UPDATE users SET email_verification_status = 'VERIFIED' "
                "WHERE is_verified = 1 AND email_verification_status = 'PENDING_VERIFICATION'"
            ))
            conn.execute(text(
                "UPDATE users SET email_verified_at = created_at "
                "WHERE is_verified = 1 AND email_verified_at IS NULL"
            ))
            conn.execute(text(
                "UPDATE users SET account_approval_status = 'APPROVED', "
                "email_admin_approved = 1 "
                "WHERE role = 'admin' OR (is_active = 1 AND "
                "(is_verified = 1 OR review_status = 'APPROVED'))"
            ))
            conn.execute(text(
                "UPDATE users SET account_approval_status = 'REJECTED' "
                "WHERE review_status = 'REJECTED'"
            ))
            conn.execute(text(
                "UPDATE users SET account_approval_status = 'SUSPENDED', is_active = 0 "
                "WHERE review_status = 'SUSPENDED'"
            ))
            conn.execute(text(
                "UPDATE users SET registration_reference = 'BL-LEGACY-' || id "
                "WHERE registration_reference IS NULL"
            ))
            conn.execute(text(
                "UPDATE users SET email_verification_status = 'NOT_REVIEWED' "
                "WHERE email_verification_status IN ('PENDING_VERIFICATION', 'ADMIN_APPROVAL_REQUIRED')"
            ))
            conn.execute(text(
                "CREATE INDEX IF NOT EXISTS ix_users_registration_fingerprint "
                "ON users (registration_fingerprint)"
            ))
            if "verification_token" not in user_cols:
                conn.execute(text("ALTER TABLE users ADD COLUMN verification_token VARCHAR(255)"))
            if "verification_token_expires_at" not in user_cols:
                conn.execute(text("ALTER TABLE users ADD COLUMN verification_token_expires_at DATETIME"))
            if "verification_sent_at" not in user_cols:
                conn.execute(text("ALTER TABLE users ADD COLUMN verification_sent_at DATETIME"))
            if "reset_token" not in user_cols:
                conn.execute(text("ALTER TABLE users ADD COLUMN reset_token VARCHAR(255)"))
            if "reset_token_expires_at" not in user_cols:
                conn.execute(text("ALTER TABLE users ADD COLUMN reset_token_expires_at DATETIME"))
            notif_cols = conn.execute(text("PRAGMA table_info(notifications)")).fetchall()
            notif_request = next((col for col in notif_cols if col[1] == "request_id"), None)
            if notif_request and notif_request[3]:
                conn.execute(text("ALTER TABLE notifications RENAME TO notifications_legacy"))
                conn.execute(text("""
                    CREATE TABLE notifications (
                        id INTEGER PRIMARY KEY,
                        recipient_user_id INTEGER NOT NULL,
                        request_id INTEGER,
                        notification_type VARCHAR(50) NOT NULL,
                        title VARCHAR(200) NOT NULL,
                        message TEXT NOT NULL,
                        is_read BOOLEAN NOT NULL DEFAULT 0,
                        created_at DATETIME NOT NULL,
                        read_at DATETIME,
                        FOREIGN KEY(recipient_user_id) REFERENCES users(id) ON DELETE CASCADE,
                        FOREIGN KEY(request_id) REFERENCES blood_requests(id) ON DELETE CASCADE,
                        UNIQUE(request_id, recipient_user_id, notification_type)
                    )
                """))
                conn.execute(text("""
                    INSERT INTO notifications (
                        id, recipient_user_id, request_id, notification_type, title, message,
                        is_read, created_at, read_at
                    )
                    SELECT id, recipient_user_id, request_id, notification_type, title, message,
                           is_read, created_at, read_at
                    FROM notifications_legacy
                """))
                conn.execute(text("DROP TABLE notifications_legacy"))
            notif_cols = [row[1] for row in conn.execute(text("PRAGMA table_info(notifications)")).fetchall()]
            for col_name, col_type in [
                ("delivery_channel", "VARCHAR(20) NOT NULL DEFAULT 'IN_APP'"),
                ("delivery_status", "VARCHAR(20) NOT NULL DEFAULT 'DELIVERED'"),
                ("delivery_attempts", "INTEGER NOT NULL DEFAULT 1"),
                ("sent_at", "DATETIME"),
                ("delivered_at", "DATETIME"),
                ("failed_at", "DATETIME"),
                ("failure_reason", "TEXT"),
            ]:
                if col_name not in notif_cols:
                    conn.execute(text(f"ALTER TABLE notifications ADD COLUMN {col_name} {col_type}"))
            conn.execute(text(
                "UPDATE notifications SET delivered_at = created_at "
                "WHERE delivery_status = 'DELIVERED' AND delivered_at IS NULL"
            ))
            conn.execute(text(
                "UPDATE notifications SET sent_at = created_at "
                "WHERE delivery_status = 'DELIVERED' AND sent_at IS NULL"
            ))
            dp_cols = [r[1] for r in conn.execute(text("PRAGMA table_info(donor_profiles)")).fetchall()]
            for col_name, col_type in [
                ("date_of_birth", "DATE"),
                ("gender", "VARCHAR(30)"),
                ("state", "VARCHAR(100)"),
                ("district", "VARCHAR(100)"),
                ("pin_code", "VARCHAR(20)"),
                ("profile_photo_url", "VARCHAR(500)"),
                ("address", "VARCHAR(300)"),
                ("availability_status", "VARCHAR(30) NOT NULL DEFAULT 'AVAILABLE'"),
                ("preferred_contact_method", "VARCHAR(20)"),
                ("emergency_available", "BOOLEAN NOT NULL DEFAULT 0"),
            ]:
                if col_name not in dp_cols:
                    conn.execute(text(f"ALTER TABLE donor_profiles ADD COLUMN {col_name} {col_type}"))

            # Donation Participations table: check if REQUESTER_CONFIRMED is in table constraint
            res_part = conn.execute(text("PRAGMA table_info(donation_participations)")).fetchall()
            part_cols = [r[1] for r in res_part] if res_part else []
            if part_cols:
                ddl_row = conn.execute(text("SELECT sql FROM sqlite_master WHERE type='table' AND name='donation_participations'")).fetchone()
                ddl = ddl_row[0] if ddl_row else ""
                if "REQUESTER_CONFIRMED" not in ddl or "EXPIRED" not in ddl:
                    conn.execute(text("PRAGMA foreign_keys=OFF"))
                    conn.execute(text("""
                        CREATE TABLE donation_participations_v2 (
                            id INTEGER NOT NULL PRIMARY KEY,
                            request_id INTEGER NOT NULL,
                            donor_id INTEGER NOT NULL,
                            donor_user_id INTEGER NOT NULL,
                            status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
                            accepted_at DATETIME,
                            declined_at DATETIME,
                            expired_at DATETIME,
                            donation_reported_at DATETIME,
                            donation_date DATE,
                            units_donated INTEGER NOT NULL DEFAULT 1,
                            hospital_name VARCHAR(200),
                            hospital_location VARCHAR(200),
                            proof_reference VARCHAR(200),
                            donor_notes VARCHAR(500),
                            requester_user_id INTEGER,
                            requester_confirmation_status VARCHAR(30),
                            requester_confirmed_at DATETIME,
                            requester_confirmed_date DATE,
                            requester_confirmed_units INTEGER,
                            requester_rejection_reason VARCHAR(500),
                            requester_notes VARCHAR(500),
                            admin_user_id INTEGER,
                            admin_decision VARCHAR(30),
                            admin_decision_at DATETIME,
                            admin_notes VARCHAR(500),
                            clarification_requested_at DATETIME,
                            clarification_notes VARCHAR(500),
                            verified_at DATETIME,
                            completed_at DATETIME,
                            cancelled_at DATETIME,
                            created_at DATETIME NOT NULL,
                            updated_at DATETIME NOT NULL,
                            CONSTRAINT check_participation_status CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'DONATION_REPORTED', 'REQUESTER_CONFIRMED', 'REQUESTER_REJECTED', 'VERIFICATION_PENDING', 'ADMIN_APPROVED', 'ADMIN_REJECTED', 'CLARIFICATION_REQUIRED', 'COMPLETED', 'CANCELLED', 'EXPIRED', 'CERTIFICATE_ISSUED', 'CERTIFICATE_REVOKED')),
                            CONSTRAINT uq_request_donor_participation UNIQUE (request_id, donor_id),
                            FOREIGN KEY(request_id) REFERENCES blood_requests (id) ON DELETE CASCADE,
                            FOREIGN KEY(donor_id) REFERENCES donor_profiles (id) ON DELETE CASCADE,
                            FOREIGN KEY(donor_user_id) REFERENCES users (id) ON DELETE CASCADE
                        )
                    """))
                    common_cols = [c for c in part_cols if c in [
                        "id", "request_id", "donor_id", "donor_user_id", "status",
                        "accepted_at", "declined_at", "expired_at", "donation_reported_at", "donation_date",
                        "units_donated", "hospital_name", "hospital_location", "proof_reference",
                        "donor_notes", "verified_at", "completed_at", "cancelled_at",
                        "requester_user_id", "requester_confirmation_status",
                        "requester_confirmed_at", "requester_confirmed_date",
                        "requester_confirmed_units", "requester_rejection_reason",
                        "requester_notes", "admin_user_id", "admin_decision",
                        "admin_decision_at", "admin_notes", "clarification_requested_at",
                        "clarification_notes", "created_at", "updated_at"
                    ]]
                    cols_str = ", ".join(common_cols)
                    conn.execute(text(f"INSERT INTO donation_participations_v2 ({cols_str}) SELECT {cols_str} FROM donation_participations"))
                    conn.execute(text("DROP TABLE donation_participations"))
                    conn.execute(text("ALTER TABLE donation_participations_v2 RENAME TO donation_participations"))
                    conn.execute(text("PRAGMA foreign_keys=ON"))
                else:
                    missing = [
                        ("requester_user_id", "INTEGER"),
                        ("requester_confirmation_status", "VARCHAR(30)"),
                        ("requester_confirmed_at", "DATETIME"),
                        ("requester_confirmed_date", "DATE"),
                        ("requester_confirmed_units", "INTEGER"),
                        ("requester_rejection_reason", "VARCHAR(500)"),
                        ("requester_notes", "VARCHAR(500)"),
                        ("admin_user_id", "INTEGER"),
                        ("admin_decision", "VARCHAR(30)"),
                        ("admin_decision_at", "DATETIME"),
                        ("admin_notes", "VARCHAR(500)"),
                        ("clarification_requested_at", "DATETIME"),
                        ("clarification_notes", "VARCHAR(500)"),
                        ("expired_at", "DATETIME"),
                    ]
                    for col_name, col_type in missing:
                        if col_name not in part_cols:
                            conn.execute(text(f"ALTER TABLE donation_participations ADD COLUMN {col_name} {col_type}"))
            if part_cols:
                for index_name, column_name in [
                    ("ix_donation_participations_request_id", "request_id"),
                    ("ix_donation_participations_donor_id", "donor_id"),
                    ("ix_donation_participations_donor_user_id", "donor_user_id"),
                    ("ix_donation_participations_status", "status"),
                    ("ix_donation_participations_requester_user_id", "requester_user_id"),
                    ("ix_donation_participations_admin_user_id", "admin_user_id"),
                ]:
                    conn.execute(text(
                        f"CREATE INDEX IF NOT EXISTS {index_name} ON donation_participations ({column_name})"
                    ))

            # Certificates table: status, units_donated, revoked_at, revoked_by_user_id, revocation_reason
            res_cert = conn.execute(text("PRAGMA table_info(certificates)")).fetchall()
            cert_cols = [r[1] for r in res_cert] if res_cert else []
            if cert_cols:
                if "status" not in cert_cols:
                    conn.execute(text("ALTER TABLE certificates ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'ISSUED'"))
                if "units_donated" not in cert_cols:
                    conn.execute(text("ALTER TABLE certificates ADD COLUMN units_donated INTEGER NOT NULL DEFAULT 1"))
                if "revoked_at" not in cert_cols:
                    conn.execute(text("ALTER TABLE certificates ADD COLUMN revoked_at DATETIME"))
                if "revoked_by_user_id" not in cert_cols:
                    conn.execute(text("ALTER TABLE certificates ADD COLUMN revoked_by_user_id INTEGER"))
                if "revocation_reason" not in cert_cols:
                    conn.execute(text("ALTER TABLE certificates ADD COLUMN revocation_reason VARCHAR(500)"))

            conn.commit()
    except Exception as exc:
        logger.warning(f"Schema migration skipped or failed: {exc}")

# Schema migrations are applied by startup_event after create_tables().


def heal_existing_donor_coordinates():
    """
    Ensure existing registered donors with missing coordinates are geocoded
    so they appear in nearby donor discovery.
    """
    if SessionLocal is None:
        return

    db = SessionLocal()
    try:
        # Cap synchronous geocoding on serverless cold starts to avoid timeouts
        limit = 5 if os.environ.get("VERCEL") else 100
        donors_without_coords = (
            db.query(DonorProfile)
            .filter((DonorProfile.latitude.is_(None)) | (DonorProfile.longitude.is_(None)))
            .limit(limit)
            .all()
        )

        for donor in donors_without_coords:
            if donor.city:
                coords = geocode_location(donor.city, donor.locality)
                if coords:
                    donor.latitude = coords[0]
                    donor.longitude = coords[1]

        db.commit()

        # Initialize deferral policy default if needed
        get_or_create_deferral_policy(db)
    except Exception as exc:
        db.rollback()
        logger.warning(f"Could not backfill legacy donor coordinates: {exc}")
    finally:
        db.close()


# Ensure DB schema and tables are initialized even if serverless runtime bypasses ASGI lifespan
if os.environ.get("VERCEL") and not _initialized:
    try:
        startup_event()
    except Exception as exc:
        logger.warning(f"Serverless eager initialization warning: {exc}")


@app.get("/")
def root():
    return {
        "message": "Welcome to BloodLife API",
        "status": "running"
    }


@app.get("/api/health")
def health_check():
    db_status = "unconfigured"
    db_dialect = None
    if engine is not None:
        db_dialect = engine.dialect.name
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            db_status = "connected"
        except Exception as exc:
            logger.error(f"Health check DB error: {type(exc).__name__}")
            db_status = "error"

    return {
        "ok": db_status == "connected",
        "service": "BloodLife API",
        "version": "1.0.0",
        "environment": settings.ENVIRONMENT,
        "database": db_status,
        "dialect": db_dialect,
    }
