# ScamShield-AI

ScamShield-AI helps you check links for signs of phishing before you open them. Paste a link into the website to see its risk level, or install the Chrome extension to get warnings as you browse.

## Key features

| Component | What you can do |
| --- | --- |
| Website | Scan URLs, view domain information, and report suspicious websites. |
| Chrome extension | Automatically check the page you're viewing and receive a warning if the extension detects a risk. |
| Admin dashboard | Review scan history, process reports, and manage lists of allowed and blocked URLs. |

## How does ScamShield-AI check a URL?

1. The backend validates the URL format and checks for a matching rule set by an administrator.
2. If no rule matches, it looks up the URL in the lists of phishing and safe URLs stored in Supabase.
3. If neither list contains the URL, the backend checks the domain and queries any configured threat intelligence services. When needed, the AI model analyzes the URL to assess the risk.
4. The backend saves the scan result and returns the verdict, risk level, and source of the assessment.

### Understanding scan results

The `status` field in the API response can contain any of the following values.

| Result | Meaning |
| --- | --- |
| `Safe` | ScamShield-AI assessed the URL as safe at the time of the scan. |
| `Phishing` | The URL shows signs of phishing or appears on a blocklist. |
| `Phishing/Malicious` | URLhaus has identified the URL as malicious. |
| `DomainNotFound` | DNS indicates that the domain does not exist. Check the address you entered. |

The `source` field tells you how ScamShield-AI reached its verdict. For example, `ai_analysis` means the verdict came from the AI model, while `admin_blacklist` means an administrator blocked the URL.

## Technologies and project structure

| Directory | Contents |
| --- | --- |
| [frontend/](frontend/) | User and admin interfaces built with HTML, CSS, and JavaScript. |
| [backend/src/](backend/src/) | Public API built with Python and FastAPI to handle URL scans. |
| [backend/models/](backend/models/) | Pretrained TensorFlow/Keras and XGBoost models ready to use after setup. |
| [backend/admin/](backend/admin/) | Admin API for sign-in, report review, URL rules, and scan history. |
| [supabase/migrations/](supabase/migrations/) | SQL scripts for setting up the database. |
| [scamshield-extension/](scamshield-extension/) | Source code for the Chrome extension. |
| [tests/](tests/) | Tests for the APIs and the admin dashboard's JavaScript code. |

## Running the project on Windows

### 1. Install dependencies

Install Python 3.11, then open PowerShell in the directory containing `requirements.txt`.

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

### 2. Connect to Supabase

Copy `.env.example` to `.env` in the project root. Enter your Supabase project details and the frontend address using the example below.

```dotenv
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_KEY=YOUR_PUBLISHABLE_OR_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=YOUR_SECRET_OR_SERVICE_ROLE_KEY
SCAMSHIELD_CORS_ORIGINS=http://localhost:5500
SCAMSHIELD_ADMIN_RULES_ENABLED=false
```

Keep `SUPABASE_SERVICE_ROLE_KEY` on the backend and never upload your `.env` file to GitHub.

For a new Supabase project, run [20261207_admin_contract.sql](supabase/migrations/20261207_admin_contract.sql) first, then run [20261207_anonymous_client.sql](supabase/migrations/20261207_anonymous_client.sql).

These scripts do not create the two URL tables required for scanning. Create or import both tables with the columns `id`, `url`, and `label`. Make sure the public key has read access to both tables.

- `phisurl_cleaned` stores phishing URLs with `label = 0`.
- `safeurl_cleaned` stores safe URLs with `label = 1`.

### 3. Run the website

Open two PowerShell windows in the project root. Keep both processes running while you use the website.

**Window 1 — Start the backend**

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.src.main:app --port 8000
```

**Window 2 — Start the frontend**

```powershell
.\.venv\Scripts\python.exe -m http.server 5500 --bind 127.0.0.1 --directory frontend
```

Open the [URL scanner](http://localhost:5500/) and try scanning `https://example.com/`. You can also open the [report form](http://localhost:5500/bao-cao.html) or browse the [API documentation](http://localhost:8000/docs).

If the website loads but you can't scan a URL, check these two endpoints.

- [/health](http://localhost:8000/health) shows whether the backend loaded the models. If it did, you'll see `"models_loaded": true`.
- [/stats](http://localhost:8000/stats) shows the number of URLs in each table. If you see `"status": "unavailable"`, check your Supabase connection, table names, and read permissions.

### 4. Run the admin dashboard (optional)

Open a third PowerShell window in the project root and run the following command.

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.admin.main:app --port 8001
```

Sign in to the [admin dashboard](http://localhost:5500/admin.html) with a Supabase Auth account whose profile has `role = 'admin'` and `is_active = true` in the `scamshield_profiles` table. To edit the URL lists, set `SCAMSHIELD_ADMIN_RULES_ENABLED=true` in `.env` and restart the admin API.

For example, when a user reports a suspected phishing site, an administrator can review the URL and the reason for the report. If the administrator confirms that the site shows signs of phishing, they can add the URL to the blocklist so future scans flag it.

## Installing the Chrome extension

By default, the extension sends URLs to a hosted server. To use your local setup, open [config.js](scamshield-extension/config.js) and set `API_BASE` to `http://localhost:8000` and `SITE_URL` to `http://localhost:5500/`.

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the `scamshield-extension` directory containing `manifest.json`.
