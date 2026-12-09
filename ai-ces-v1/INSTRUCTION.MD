# AI-CES v1 — AI-Powered Class Schedule Generator & Conflict Resolution System

An AI-powered academic class scheduling and real-time conflict resolution web application built for the **College of Computer Studies (BSIT & BSCS)**. Powered by **Google OR-Tools (CP-SAT)**, **FastAPI**, **MongoDB Atlas**, and **React + TypeScript + Vite**.

## Quick Start (Every Time You Open the Project)

1. Open the **`ai-ces-v1`** root folder in **VS Code** (the folder containing `backend/`, `src/`, `.env`, and `package.json`—make sure your terminal prompt ends in `ai-ces-v1>`).
2. **Terminal 1 — Start the FastAPI Backend (Port 8000):**

   **Windows (PowerShell):**
   ```powershell
   .\.venv\Scripts\Activate.ps1
   uvicorn backend.main:app --reload --port 8000
   ```

   **macOS / Linux:**
   ```bash
   source .venv/bin/activate
   uvicorn backend.main:app --reload --port 8000
   ```

3. **Terminal 2 — Start the React / Vite Frontend (Port 3000):**
   Click **`+`** in the VS Code terminal panel to open a second terminal and run:
   ```bash
   npm run dev
   ```

4. **Open in your browser:**
   - **Web App:** `http://localhost:3000`
   - **API Docs (Swagger):** `http://127.0.0.1:8000/docs`
5. **When you are done:** Press **`Ctrl + C`** in both terminals to stop the servers cleanly.

> **When dependencies change** (e.g., after pulling new code): re-run `pip install -r backend/requirements.txt` (with `.venv` active) and/or `npm install --legacy-peer-deps`.

## Default Demo Accounts

| Role | Username | Password | Access Scope |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin` | `admin123` | Full system access + User Management (add/edit/delete users & link instructors) |
| **Main Scheduler** | `scheduler` | `scheduler123` | Dashboard, AI Optimizer, Schedule Workspace, Master Data, Library & Exports |
| **Instructor** | `instructor` | `instructor123` | Read-only view & export of **Finalized** schedules only |

## Key Features

- **Role-Based Authentication (Login / Logout):** JWT-secured access for **Admin**, **Main Scheduler**, and **Instructor** accounts.
- **Automated Semester Scheduling (OR-Tools CP-SAT):** Generates conflict-free class schedules per semester (`1st Sem`, `2nd Sem`, `Summer`) from `07:00 AM` to `09:00 PM` (28 half-hour slots) across `MTH`, `TF`, `W`, and `S`, strictly respecting the **fixed 12:00 PM – 01:00 PM lunch break**.
- **Academic Load, Forte & Availability Rules:**
  - **Part-Time Faculty:** Strict cap of 5 loads (15 units) with per-day start/end time availability windows.
  - **Full-Time Faculty:** Up to 8 regular loads (24 units); assignments above 24 units are flagged as **Extra Load**.
  - **Subject Forte:** Strongly prioritized by the solver; manual assignments outside an instructor's forte surface as a non-blocking **warning** rather than a hard conflict.
- **Flexible Session Durations & Optional Enrollee Size:** Supports 1.5h (`MTH`/`TF`) and 3h (`W`/`S`) lectures, 2h (`W`/`S`) PE/PATHFit, and 2.5h (`MTH`/`TF`) or 5h (`W`/`S`) lec+lab classes. Enrollee size is optional and enforced against room capacity only when provided.
- **No-Conflict Class Merging & Hard Locks:** Supports shared PATHFit/PE classes (`M-GYM`), low-enrollment cross-program merges (e.g., `GED109` + `ICT227N`), and immutable pre-locked institutional/GED blocks.
- **Draft Workspace with Undo / Redo & Explicit Save:** Edits remain in draft mode with **Undo (`Ctrl+Z`)**, **Redo (`Ctrl+Y`)**, **Discard**, real-time conflict detection, one-click **AI Auto-Resolve**, and a **Save Confirmation Modal** before committing to MongoDB.
- **Master Data, 7-Day Trash & Dual Exports:**
  - Full CRUD for **Instructors**, **Rooms**, and **Subjects** (classified by **Subject Area**: `College of Arts, Sciences, and Education`, `College of Computer Studies`, `Physical Education`, `CMT/NSTP`).
  - Bulk CSV Offerings Import (`Year Level,Subject Code,Description,Section Code,Lec,Lab,Units`).
  - Soft-delete schedules to a **7-day Trash** (auto-expiring via MongoDB TTL) with restore confirmation.
  - Export **Semestral Class List (`.CSV`)** or a formatted multi-sheet **Class Schedule Matrix (`.XLSX`)**.

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Backend API** | Python 3.11+, FastAPI, Pydantic v2, Uvicorn, PyJWT |
| **Optimization Engine** | Google OR-Tools (`cp_model` / CP-SAT Solver) |
| **Database** | MongoDB Atlas (async via Motor + PyMongo) |
| **Excel Export** | OpenPyXL |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS, Lucide React |
| **Testing** | Pytest, HTTPX |

## Project Structure

```text
ai-ces-v1/
├── backend/
│   ├── main.py                # FastAPI routes, RBAC, CSV import, exports, startup seeding
│   ├── auth.py                # Password hashing (PBKDF2) & JWT authentication/role guards
│   ├── database.py            # Async Motor MongoDB Atlas connection & indexes (incl. 7-day TTL)
│   ├── models.py              # Pydantic schemas & 30-minute time-slot / lunch helpers
│   ├── solver.py              # Google OR-Tools CP-SAT generator & minimal-perturbation resolver
│   ├── validator.py           # Deterministic real-time conflict detector & load calculator
│   ├── excel_export.py        # Formatted multi-sheet .xlsx Schedule Matrix builder
│   ├── seed.py                # Sample BSCS/BSIT data & default demo user accounts
│   ├── requirements.txt       # Python dependencies
│   ├── .env.example           # Backend environment template
│   └── tests/
│       └── test_solver.py     # Pytest suite for solver & validator rules
├── src/
│   ├── api/                   # FastAPI client & local fallback engine
│   ├── components/            # LoginView, DashboardView, ScheduleWorkspace, BlockEditorModal,
│   │                          # ConflictAlertModal, SaveScheduleModal, UnsavedChangesModal,
│   │                          # MasterDataView, ScheduleLibraryView, UserManagementView,
│   │                          # InstructorScheduleView
│   ├── types/                 # Shared TypeScript interfaces
│   ├── utils/                 # Time-slot helpers & client-side xlsx matrix builder
│   └── App.tsx                # Main application shell & role-based navigation
├── package.json
├── vite.config.ts
└── .env.example               # Frontend environment template
```

## First-Time Setup & Installation

### Prerequisites

- **Python 3.11 or 3.12** (`python --version`)
- **Node.js 18+** and **npm** (`node --version`, `npm --version`)
- A **MongoDB Atlas** cluster (free M0 tier supported)

### 1. Clone the Repository

```bash
git clone <your-repository-url>
cd ai-ces-v1
```

### 2. Configure MongoDB Atlas

1. Log in to **MongoDB Atlas** and open your cluster.
2. Under **Security → Database Access**, create a database user with **Read and write to any database** permissions.
3. Under **Security → Network Access**, add your current IP address (or `0.0.0.0/0` for local development).
4. Click **Connect → Drivers → Python** and copy your `mongodb+srv://...` connection string.

### 3. Create the `.env` File

Create a `.env` file in the **project root (`ai-ces-v1/.env`)**:

```env
# Backend (FastAPI + MongoDB Atlas + OR-Tools + JWT)
MONGODB_URI="mongodb+srv://<username>:<password>@<cluster-url>/?retryWrites=true&w=majority"
MONGODB_DB_NAME="aices_ccs"
CORS_ORIGINS="http://localhost:3000,http://localhost:5173"
SOLVER_MAX_TIME_SECONDS=30.0
SOLVER_NUM_WORKERS=4
AUTO_SEED_ON_STARTUP=true
JWT_SECRET_KEY="change-this-to-a-long-random-secret"
JWT_EXPIRE_MINUTES=480

# Frontend (Vite + React)
VITE_API_URL="http://localhost:8000"
```

> **Security Note:** Never commit `.env` or real database passwords to Git. Keep placeholder values only in `.env.example`.

### 4. Install Backend Dependencies

Run from the **project root (`ai-ces-v1/`)**:

**Windows (PowerShell):**
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend\requirements.txt
```

**macOS / Linux:**
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
```

### 5. Install Frontend Dependencies

```bash
npm install --legacy-peer-deps
```

## Running Backend Tests

With `.venv` active in the project root:

```bash
pytest backend/tests/test_solver.py -v
```

## Key API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` / `GET` | `/api/auth/login`, `/api/auth/me`, `/api/auth/logout` | Authenticate users and inspect active session |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/users` | Admin-only user management |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/instructors`, `/api/rooms`, `/api/subjects` | Manage Master Data (availability windows, forte, capacity, subject area) |
| `GET` / `POST` / `DELETE` | `/api/semesters` | Manage semesters & soft-delete to 7-day Trash |
| `GET` / `POST` / `DELETE` | `/api/trash` | View trashed schedules, restore (replace active), or permanently delete |
| `POST` | `/api/import/offerings-csv` | Bulk-import section offerings from the 7-column CSV format |
| `GET` / `PUT` | `/api/schedules/{semester_id}`, `.../save` | Fetch filtered schedules and explicitly commit draft changes |
| `POST` | `/api/schedules/{semester_id}/generate` | Run full OR-Tools CP-SAT schedule generation |
| `POST` | `/api/schedules/{semester_id}/auto-resolve` | Run minimal-perturbation conflict auto-resolution |
| `GET` | `/api/schedules/{semester_id}/export` | Download `view=class_list` (`.csv`) or `view=matrix` (`.xlsx`) |

## Troubleshooting

- **Commands fail with "file not found" or "`.venv` not recognized":** Make sure your terminal is in the `ai-ces-v1` root folder (not inside `backend/` or `.venv/`).
- **PowerShell blocks `.venv\Scripts\Activate.ps1`:** Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, then re-run activation.
- **`ModuleNotFoundError: No module named 'jwt'` or `'openpyxl'`:** Activate `.venv` and run `pip install -r backend\requirements.txt`.
- **`motor==3.6.0` / `pymongo` conflict:** Keep `pymongo==4.9.2` in `backend/requirements.txt`.
- **`npm install` `ERESOLVE` error (`esbuild` / `vite`):** Run `npm install --legacy-peer-deps`.
- **VS Code shows a stale `Cannot find module` red underline after copying files:** Press `Ctrl + Shift + P` → run **`TypeScript: Restart TS Server`**.
- **MongoDB connection timeout:** Check that your IP is whitelisted in **MongoDB Atlas → Network Access** and that your password contains no unencoded `@` or `#` characters.