
raw_frontend_urls = [
    u.strip().rstrip("/")
    for u in (settings.FRONTEND_URL or "").split(",")
    if u.strip()
]

raw_extra_origins = [
    u.strip().rstrip("/")
    for u in (settings.ALLOWED_ORIGINS or "").split(",")
    if u.strip()
]

allowed_origins = list(dict.fromkeys([
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://blood-life-46dn.vercel.app",
    "https://bloodlife.up.railway.app",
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
