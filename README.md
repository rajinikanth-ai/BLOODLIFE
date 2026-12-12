# 🩸 BloodLife — Community Blood Donor Registry

**Connecting blood donors with people in need. Saving lives through technology.**

BloodLife is a community-focused blood donor registry and emergency blood request coordination platform. It helps people discover eligible donors, coordinate blood requests, track donation activities and improve transparency through administrative review.

Built to support **United Nations Sustainable Development Goals (SDG 3: Good Health and Well-being and SDG 11: Sustainable Cities and Communities).**

---

## 🌟 Key Features

### 👤 Account Management
- User registration and secure authentication.
- Password hashing and protected sessions.
- Admin-controlled account verification and approval.
- Pending approval screen for newly registered users.
- Donor profile management.

### 🩸 Donor Management
- Blood group-based donor discovery.
- Location-based donor discovery.
- Donor availability management.
- Donor profile and contact preferences.

### 🚨 Emergency Blood Requests
- Create and manage blood requests.
- Find potential donors using approval, availability, consent, emergency preference, deferral, profile completeness and search-radius checks.
- Request one donor directly and track delivery, acceptance, decline, expiry or failure without exposing contact details prematurely.
- Select Whole Blood, PRBC, Platelets, Plasma (FFP) or Cryoprecipitate; multiple selections are subject to the treating team's instructions.
- Donor acceptance and decline workflow.
- Requester and donor coordination.
- Request and donation lifecycle tracking, including search-radius escalation.
- In-app notification delivery status and retry tracking. Delivery confirmation means the BloodLife inbox record was committed; this does not represent SMS, email or push delivery.

### 🛡️ Security and Trust
- Secure password hashing.
- Account approval workflow.
- Suspicious activity and fraud-risk monitoring.
- Rate limiting.
- Administrative review and moderation.
- Donation verification and audit-oriented records.

### 📊 Platform Management
- Administrative dashboard.
- Admin member account details and emergency monitoring.
- Blood request management.
- Donation lifecycle monitoring.
- Notifications and analytics.
- Reports and donation certificates.
- English, Hindi and Tamil platform-help chatbot. It does not provide medical advice.

> Whole Blood is collected before component separation. A treating doctor or blood bank must confirm the clinically required component and transfusion compatibility.

Database updates for the enhancement are applied as idempotent additive schema changes during backend startup, preserving the existing deployment flow.

---

## 🧰 Technology Stack

| Component | Technology |
|---|---|
| Frontend | React 19, TypeScript |
| Build Tool | Vite |
| Styling | Tailwind CSS |
| Backend | Python, FastAPI |
| Database ORM | SQLAlchemy |
| Database | PostgreSQL / Neon, SQLite |
| Migrations | Alembic |
| Authentication | JWT |
| Password Security | Argon2 |
| Maps | Leaflet, React Leaflet |
| Deployment | Vercel / Netlify |

---

## 📁 Project Structure

```text
BloodLife/
│
├── backend/
│   ├── app/
│   │   ├── api/
│   │   ├── core/
│   │   ├── db/
│   │   ├── models/
│   │   ├── services/
│   │   └── main.py
│   │
│   ├── requirements.txt
│   └── scripts/
│
├── frontend/
│   ├── src/
│   ├── public/
│   ├── package.json
│   └── index.html
│
└── README.md
```

---

## 🚀 Getting Started

### Prerequisites

Install the following:

- Python 3.11 or newer.
- Node.js and npm.
- Git.
- A database: SQLite for local development or PostgreSQL for production.

### 1. Clone the repository

```bash
git clone https://github.com/ABPAVANKUMAR/BloodLife.git
cd BloodLife
```

### 2. Configure the backend

```bash
cd backend
```

Create a virtual environment:

**Windows:**
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

**Linux / macOS:**
```bash
python3 -m venv .venv
source .venv/bin/activate
```

Install dependencies:

```bash
pip install -r requirements.txt
```

### 3. Configure environment variables

Create a `.env` file inside the `backend` directory.

Example for local SQLite development:

```env
ENVIRONMENT=development
DATABASE_URL=sqlite:///./bloodlife.db
SECRET_KEY=replace-with-a-long-random-secret
FRONTEND_URL=http://localhost:5173
```

For PostgreSQL, use your own PostgreSQL connection URL:

```env
DATABASE_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require
```

Never commit `.env` files, database passwords, production secrets or private credentials.

### 4. Start the backend

From the `backend` directory:

```bash
uvicorn app.main:app --reload
```

Backend API:

```text
http://127.0.0.1:8000
```

Interactive API documentation:

```text
http://127.0.0.1:8000/docs
```

### 5. Start the frontend

Open another terminal:

```bash
cd BloodLife/frontend
npm install
npm run dev
```

Open the local frontend address displayed by Vite, normally:

```text
http://localhost:5173
```

---

## 🔐 Account Approval and Administration

BloodLife includes an administrative account review workflow.

Newly registered accounts can remain pending until an administrator reviews and approves them.

The application includes administrative account provisioning functionality. Follow the project's secure admin provisioning procedure when creating the initial administrator.

Do not use public registration to create an administrator account.

---

## 🗄️ Database Configuration

BloodLife supports:

- SQLite for local development.
- PostgreSQL for hosted deployments.
- Neon PostgreSQL as a managed database option.

For production deployments, configure a PostgreSQL database and a strong secret key.

Each developer must configure their own database. The repository does not provide access to the original owner's production database or user records.

---

## 🌐 Deployment

The frontend and backend can be deployed independently.

- Frontend: Vercel or Netlify.
- Backend: A compatible Python hosting platform.
- Database: PostgreSQL / Neon.

Configure your own environment variables, database credentials, frontend URL and allowed CORS origins before deployment.

A successful deployment does not automatically mean that every application workflow has been production-tested.

---

## 🤝 Contributing

Contributions are welcome!

1. Fork this repository.
2. Create a feature branch.
3. Implement your changes.
4. Test your changes.
5. Submit a Pull Request.

Please avoid committing secrets, private user data or production database information.

---

## ⚠️ Important Disclaimer

BloodLife is a technology platform intended to support blood donor discovery and coordination.

It is not a substitute for professional medical advice, hospital blood banks, clinical compatibility testing or medical supervision.

All blood transfusions and medical decisions must be handled by qualified healthcare professionals.

---

## 🎯 Vision

Our vision is to build an accessible, transparent and community-driven blood donation ecosystem where technology helps connect donors and recipients when every
