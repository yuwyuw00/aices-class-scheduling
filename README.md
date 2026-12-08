# AI-CES v1 — AI-Powered Class Schedule Generator & Conflict Resolution System

An AI-powered academic class scheduling and real-time conflict resolution web application built for the **College of Computer Studies (BSIT & BSCS)**. Powered by **Google OR-Tools (CP-SAT)**, **FastAPI**, **MongoDB Atlas**, and **React + TypeScript + Vite**.

## Key Features

- **Automated Semester Scheduling (OR-Tools CP-SAT):** Generates conflict-free class schedules per semester (`1st Sem`, `2nd Sem`, `Summer`) across `07:00 AM – 09:00 PM` (28 half-hour slots) and day patterns `MTH`, `TF`, `W`, and `S`.
- **Academic Load & Availability Enforcement:**
  - **Part-Time Faculty:** Strict cap of 5 loads (15 units) with day and time-window availability enforcement.
  - **Full-Time Faculty:** Up to 8 regular loads (24 units), with assignments above 24 units tracked and flagged as **Extra Load**.
  - Matches assignments against each instructor's `subject_forte` and available schedule windows.
- **Flexible Session Durations:** Supports 1.5-hour (`MTH`/`TF`) and 3-hour (`W`/`S`) regular lectures, 2-hour (`W`/`S`) PE/PATHFIT classes, and 2.5-hour (`MTH`/`TF`) or 5-hour (`W`/`S`) lecture + laboratory courses.
- **No-Conflict Class Merging:** Supports shared PATHFIT/PE schedules (e.g., `PAF102` / `PAF104` in `M-GYM`) and low-enrollment cross-program merges (e.g., `GED109` for BSCS + `ICT227N` for BSIT in one room with one instructor) without triggering false conflicts.
- **Locked Pre-Scheduled Classes:** Pin GED or institutional schedules so AI generation and conflict resolution treat them as strictly immutable boundaries.
- **Manual Editing & AI Auto-Resolve:** Create or edit schedule blocks manually with instant conflict detection and a one-click **Auto-Resolve with AI** pop-up that runs minimal-perturbation CP-SAT optimization and returns a step-by-step resolution log.
- **Filtering, Master Data & Export:** Filter schedules by program (`BSCS`/`BSIT`/`GED`), year level, section (`A`, `B`, `C`), day pattern, or specific instructor; manage Instructors, Rooms, and Subjects; import offerings via CSV; and export schedules to `.CSV`.

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Backend API** | Python 3.11+, FastAPI, Pydantic v2, Uvicorn |
| **Optimization Engine** | Google OR-Tools (`cp_model` / CP-SAT Solver) |
| **Database** | MongoDB Atlas (async via Motor + PyMongo) |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS, Lucide React |
| **Testing** | Pytest, HTTPX |

## Project Structure

```text
ai-ces-v1/
├── backend/
│   ├── main.py                # FastAPI routes, CORS, CSV import/export, startup seeding
│   ├── database.py            # Async Motor MongoDB Atlas connection & index setup
│   ├── models.py              # Pydantic schemas & 30-minute time-slot utilities
│   ├── solver.py              # Google OR-Tools CP-SAT generator & minimal-perturbation resolver
│   ├── validator.py           # Deterministic real-time conflict detector & load calculator
│   ├── seed.py                # Sample BSCS & BSIT offerings, rooms, subjects & instructors
│   ├── requirements.txt       # Python dependencies
│   ├── .env.example           # Backend environment template
│   └── tests/
│       └── test_solver.py     # Pytest suite for solver & validator rules
├── src/
│   ├── api/                   # FastAPI client & local fallback engine
│   ├── components/            # Dashboard, ScheduleWorkspace, BlockEditorModal, MasterDataView, ScheduleLibraryView
│   ├── types/                 # Shared TypeScript interfaces
│   ├── utils/                 # Time-slot & day-pattern helpers
│   └── App.tsx                # Main application shell
├── package.json
├── vite.config.ts
└── .env.example               # Frontend environment template
```

## Prerequisites

- **Python 3.11 or 3.12** (`python --version`)
- **Node.js 18+** and **npm** (`node --version`, `npm --version`)
- A **MongoDB Atlas** cluster (the free M0 tier works)

## Setup & Installation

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

Create a `.env` file in the **project root** (`ai-ces-v1/.env`) and replace `<username>`, `<password>`, and `<cluster-url>` with your MongoDB Atlas details:

```env
# Backend (FastAPI + MongoDB Atlas + OR-Tools)
MONGODB_URI="mongodb+srv://<username>:<password>@<cluster-url>/?retryWrites=true&w=majority"
MONGODB_DB_NAME="aices_ccs"
CORS_ORIGINS="http://localhost:3000,http://localhost:5173"
SOLVER_MAX_TIME_SECONDS=15.0
SOLVER_NUM_WORKERS=4
AUTO_SEED_ON_STARTUP=true

# Frontend (Vite + React)
VITE_API_URL="http://localhost:8000"
```

> **Security Note:** Never commit your `.env` file or real MongoDB credentials to Git. Keep real passwords out of `.env.example`.

### 4. Install Backend Dependencies

Run all backend commands from the **project root (`ai-ces-v1/`)** so Python resolves `backend.*` package imports properly.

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

## Running the Application

Start the **backend** and **frontend** in two separate terminals from the `ai-ces-v1/` root folder.

### Terminal 1 — Start FastAPI Backend (Port 8000)

```bash
# Make sure your Python virtual environment (.venv) is activated
uvicorn backend.main:app --reload --port 8000
```

- Because `AUTO_SEED_ON_STARTUP=true`, the server automatically connects to MongoDB Atlas, creates indexes, and seeds the sample BSCS/BSIT data if the database is empty.
- Interactive API docs (Swagger UI): `http://127.0.0.1:8000/docs`

### Terminal 2 — Start React / Vite Frontend (Port 3000)

```bash
npm run dev
```

- Open the web application at **`http://localhost:3000`**.

## Running Backend Tests

With `.venv` active in the project root:

```bash
pytest backend/tests/test_solver.py -v
```

This verifies locked-slot immutability, part-time 15-unit caps, full-time 24-unit + extra load behavior, session durations (`1.5h`, `2h`, `2.5h`, `3h`, `5h`), merged classes, and minimal-perturbation conflict auto-resolution.

## Key API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/instructors` | Manage faculty records, forte, load caps, and availability windows |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/rooms` | Manage lecture rooms, laboratories, and gymnasium capacities |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/subjects` | Manage BSCS, BSIT, and GED subject catalog |
| `GET` / `POST` | `/api/semesters` | Create and switch academic semesters |
| `GET` | `/api/schedules/{semester_id}` | Fetch filtered schedule blocks (program, year, section, instructor, day) |
| `POST` | `/api/schedules/{semester_id}/generate` | Run full OR-Tools CP-SAT schedule generation |
| `POST` / `PATCH` | `/api/schedules/{semester_id}/blocks` | Manually create or edit blocks with real-time conflict validation |
| `POST` | `/api/schedules/{semester_id}/merge` | Merge equivalent/PE offerings into one conflict-free block |
| `POST` | `/api/schedules/{semester_id}/auto-resolve` | Auto-resolve active conflicts while preserving locked blocks |
| `GET` | `/api/schedules/{semester_id}/export?format=csv` | Download the schedule as `.CSV` |

## Troubleshooting

- **PowerShell blocks `.venv\Scripts\Activate.ps1`:** Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, then re-run activation.
- **`motor==3.6.0` and `pymongo` dependency conflict:** Ensure `backend/requirements.txt` pins `pymongo==4.9.2` (compatible with `motor==3.6.0`).
- **`npm install` fails with `ERESOLVE` on `esbuild` / `vite`:** Run `npm install --legacy-peer-deps` (or update `"esbuild"` in `package.json` to `"^0.28.0"`).
- **MongoDB connection timeout:** Verify your IP is whitelisted under **MongoDB Atlas → Network Access** and that your `.env` password has no unencoded special characters (such as `@` or `#`).
