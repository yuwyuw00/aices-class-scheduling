"""
AI-CES v1 — FastAPI Application & REST API Endpoints.

Runs with:
  uvicorn backend.main:app --reload --port 8000
"""

from __future__ import annotations

import asyncio
import csv
import io
import math
import os
import re
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Literal, Optional

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, HTTPException, Query, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pymongo.errors import DuplicateKeyError

from .auth import (
    create_access_token,
    get_current_user,
    hash_password,
    require_roles,
    serialize_user,
    verify_password,
)
from .database import db_manager, serialize_doc
from .models import (
    MAX_SLOT,
    MIN_SLOT,
    SUBJECT_AREAS,
    VALID_DAY_PATTERNS,
    AutoResolveRequest,
    DayPattern,
    GenerateScheduleRequest,
    GenerateScheduleResponse,
    InstructorCreate,
    InstructorResponse,
    InstructorUpdate,
    LoginRequest,
    MergeBlocksRequest,
    RoomCreate,
    RoomResponse,
    RoomUpdate,
    ScheduleBlockBase,
    ScheduleBlockCreate,
    ScheduleBlockPatch,
    ScheduleBlockResponse,
    ScheduleListResponse,
    ScheduleMutationResponse,
    ScheduleSaveRequest,
    ScheduleSaveResponse,
    ScheduleValidateRequest,
    ScheduleValidateResponse,
    SectionOfferingCreate,
    SectionOfferingResponse,
    SectionOfferingUpdate,
    SemesterCreate,
    SemesterResponse,
    SemesterUpdate,
    SubjectCreate,
    SubjectResponse,
    SubjectUpdate,
    TokenResponse,
    TrashMoveResponse,
    TrashRestoreResponse,
    TrashedScheduleSummary,
    UserCreate,
    UserResponse,
    UserUpdate,
    get_duration_slots,
    infer_subject_area,
    slot_to_compact_time_str,
    slot_to_time_str,
    utc_now,
)
from .excel_export import build_schedule_matrix_xlsx
from .seed import DEFAULT_SEMESTER_ID, seed_database
from .solver import SolverInfeasibleError, auto_resolve_schedule, generate_schedule
from .validator import compute_instructor_loads, tag_extra_load_blocks, validate_schedule

load_dotenv()

MAX_CSV_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB limit
SOLVER_MAX_TIME_SECONDS = float(os.getenv("SOLVER_MAX_TIME_SECONDS", "30.0"))
SOLVER_NUM_WORKERS = int(os.getenv("SOLVER_NUM_WORKERS", str(min(8, os.cpu_count() or 4))))
AUTO_SEED_ON_STARTUP = os.getenv("AUTO_SEED_ON_STARTUP", "true").lower() == "true"

_CSV_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _safe_csv_cell(value: Any) -> str:
    """Prevent CSV formula injection when opening exported schedules in Excel/Sheets."""
    text = str(value if value is not None else "")
    if text and text[0] in _CSV_FORMULA_PREFIXES:
        return "'" + text
    return text


def _parse_cors_origins() -> list[str]:
    raw = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:5173")
    origins = [o.strip() for o in raw.split(",") if o.strip()]
    return origins or ["http://localhost:3000", "http://localhost:5173"]


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db = await db_manager.connect()
    if AUTO_SEED_ON_STARTUP:
        await seed_database(db, force=False)
    try:
        yield
    finally:
        await db_manager.disconnect()


app = FastAPI(
    title="AI-CES v1 — CCS Class Schedule Generator & Conflict Resolution API",
    version="1.0.0",
    description=(
        "AI-powered Class Schedule Generator and Conflict Resolution System for "
        "Columban College, Inc. — College of Computer Studies (BSIT & BSCS)."
    ),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_parse_cors_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "Accept"],
)


# ---------------------------------------------------------------------------
# Internal Data Fetch Helpers
# ---------------------------------------------------------------------------


def _normalize_subject_doc(doc: dict[str, Any]) -> dict[str, Any]:
    """Ensure legacy subject documents without `subject_area` get inferred cleanly."""
    out = dict(doc)
    if out.get("subject_area") not in SUBJECT_AREAS:
        out["subject_area"] = infer_subject_area(
            str(out.get("subject_code", "")),
            str(out.get("subject_name", "")),
        )
    return out


async def _load_master_data() -> tuple[list[dict], list[dict], list[dict]]:
    db = db_manager.get_db()
    instructors = await db["instructors"].find({}).to_list(length=None)
    rooms = await db["rooms"].find({}).to_list(length=None)
    raw_subjects = await db["subjects"].find({}).to_list(length=None)
    subjects = [_normalize_subject_doc(s) for s in raw_subjects]
    return instructors, rooms, subjects


async def _ensure_semester_exists(semester_id: str) -> dict[str, Any]:
    db = db_manager.get_db()
    sem = await db["semesters"].find_one({"semester_id": semester_id})
    if not sem:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Semester '{semester_id}' not found.",
        )
    return sem


# ---------------------------------------------------------------------------
# Health & Seed
# ---------------------------------------------------------------------------


@app.get("/api/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "ai-ces-v1-backend"}


# ---------------------------------------------------------------------------
# Authentication & User Management (RBAC)
# ---------------------------------------------------------------------------


@app.post("/api/auth/login", response_model=TokenResponse)
async def login(payload: LoginRequest):
    db = db_manager.get_db()
    user_doc = await db["users"].find_one({"username": payload.username})
    if not user_doc or not verify_password(payload.password, str(user_doc.get("password_hash") or "")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not user_doc.get("is_active", True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account is deactivated. Contact your system administrator.",
        )
    token, expire_minutes = create_access_token(user_doc)
    return TokenResponse(
        access_token=token,
        expires_in_minutes=expire_minutes,
        user=UserResponse(**serialize_user(user_doc)),
    )


@app.get("/api/auth/me", response_model=UserResponse)
async def get_me(current_user: dict[str, Any] = Depends(get_current_user)):
    return UserResponse(**current_user)


@app.post("/api/auth/logout")
async def logout(_current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, bool]:
    return {"logged_out": True}


@app.get("/api/users", response_model=list[UserResponse])
async def list_users(
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN")),
):
    db = db_manager.get_db()
    docs = await db["users"].find({}).sort([("role", 1), ("username", 1)]).to_list(length=None)
    return [serialize_user(d) for d in docs]


@app.post("/api/users", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
async def create_user(
    payload: UserCreate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN")),
):
    db = db_manager.get_db()
    if payload.role == "INSTRUCTOR" and payload.linked_instructor_id:
        ins = await db["instructors"].find_one({"instructor_id": payload.linked_instructor_id})
        if not ins:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Instructor '{payload.linked_instructor_id}' not found in Master Data.",
            )

    now = utc_now()
    user_doc = {
        "user_id": f"USR-{uuid.uuid4().hex[:8].upper()}",
        "username": payload.username,
        "full_name": payload.full_name,
        "email": payload.email,
        "password_hash": hash_password(payload.password),
        "role": payload.role,
        "linked_instructor_id": payload.linked_instructor_id if payload.role == "INSTRUCTOR" else None,
        "is_active": payload.is_active,
        "created_at": now,
        "updated_at": now,
    }
    try:
        res = await db["users"].insert_one(user_doc)
    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A user with that username or email already exists.",
        )
    user_doc["_id"] = res.inserted_id
    return serialize_user(user_doc)


@app.patch("/api/users/{user_id}", response_model=UserResponse)
async def update_user(
    user_id: str,
    payload: UserUpdate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN")),
):
    db = db_manager.get_db()
    existing = await db["users"].find_one({"user_id": user_id})
    if not existing:
        raise HTTPException(status_code=404, detail=f"User '{user_id}' not found.")

    raw_updates = payload.model_dump(exclude_unset=True)
    if not raw_updates:
        raise HTTPException(status_code=400, detail="No update fields supplied.")

    next_role = raw_updates.get("role", existing["role"])
    next_active = raw_updates.get("is_active", existing.get("is_active", True))

    # Prevent deactivating or demoting the last active ADMIN
    was_active_admin = existing.get("role") == "ADMIN" and bool(existing.get("is_active", True))
    will_be_active_admin = next_role == "ADMIN" and bool(next_active)
    if was_active_admin and not will_be_active_admin:
        active_admin_count = await db["users"].count_documents({"role": "ADMIN", "is_active": True})
        if active_admin_count <= 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot demote or deactivate the last active Administrator account.",
            )

    updates: dict[str, Any] = {}
    if "full_name" in raw_updates and raw_updates["full_name"] is not None:
        updates["full_name"] = raw_updates["full_name"]
    if "email" in raw_updates and raw_updates["email"] is not None:
        updates["email"] = raw_updates["email"]
    if "role" in raw_updates and raw_updates["role"] is not None:
        updates["role"] = raw_updates["role"]
    if "is_active" in raw_updates and raw_updates["is_active"] is not None:
        updates["is_active"] = bool(raw_updates["is_active"])
    if "password" in raw_updates and raw_updates["password"]:
        updates["password_hash"] = hash_password(raw_updates["password"])

    if next_role != "INSTRUCTOR":
        updates["linked_instructor_id"] = None
    elif "linked_instructor_id" in raw_updates:
        linked_id = raw_updates["linked_instructor_id"]
        if linked_id:
            ins = await db["instructors"].find_one({"instructor_id": linked_id})
            if not ins:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Instructor '{linked_id}' not found in Master Data.",
                )
        updates["linked_instructor_id"] = linked_id

    updates["updated_at"] = utc_now()
    try:
        updated = await db["users"].find_one_and_update(
            {"user_id": user_id},
            {"$set": updates},
            return_document=True,
        )
    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Another user already uses that email address.",
        )

    if not updated:
        raise HTTPException(status_code=404, detail=f"User '{user_id}' not found.")
    return serialize_user(updated)


@app.delete("/api/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user(
    user_id: str,
    current_user: dict[str, Any] = Depends(require_roles("ADMIN")),
):
    db = db_manager.get_db()
    existing = await db["users"].find_one({"user_id": user_id})
    if not existing:
        raise HTTPException(status_code=404, detail=f"User '{user_id}' not found.")

    if existing["user_id"] == current_user["user_id"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot delete your own currently signed-in account.",
        )

    if existing.get("role") == "ADMIN" and bool(existing.get("is_active", True)):
        active_admin_count = await db["users"].count_documents({"role": "ADMIN", "is_active": True})
        if active_admin_count <= 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot delete the last active Administrator account.",
            )

    await db["users"].delete_one({"user_id": user_id})


@app.post("/api/seed")
async def trigger_seed(
    force: bool = Query(default=False),
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
) -> dict[str, Any]:
    db = db_manager.get_db()
    counts = await seed_database(db, force=force)
    return {"seeded": True, "default_semester_id": DEFAULT_SEMESTER_ID, "counts": counts}


# ---------------------------------------------------------------------------
# Master Data CRUD: Instructors
# ---------------------------------------------------------------------------


@app.get("/api/instructors", response_model=list[InstructorResponse])
async def list_instructors(
    semester_id: Optional[str] = Query(default=None),
    current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER", "INSTRUCTOR")),
):
    db = db_manager.get_db()
    instructors = await db["instructors"].find({}).sort("instructor_id", 1).to_list(length=None)

    loads_map: dict[str, dict[str, int | bool]] = {}
    if semester_id:
        can_read_semester = True
        if current_user["role"] == "INSTRUCTOR":
            sem_doc = await db["semesters"].find_one({"semester_id": semester_id})
            can_read_semester = bool(sem_doc and sem_doc.get("status") == "Finalized")
        if can_read_semester:
            blocks = await db["schedule_blocks"].find({"semester_id": semester_id}).to_list(length=None)
            subjects = await db["subjects"].find({}).to_list(length=None)
            subjects_by_code = {s["subject_code"].upper(): s for s in subjects}
            ins_by_id = {i["instructor_id"]: i for i in instructors}
            loads_map = compute_instructor_loads(blocks, subjects_by_code, ins_by_id)

    results: list[dict[str, Any]] = []
    for doc in instructors:
        out = serialize_doc(doc)
        max_loads = int(out.get("max_regular_loads", 8))
        stats = loads_map.get(out["instructor_id"])
        out["max_regular_units"] = max_loads * 3
        out["current_loads"] = int(stats["current_loads"]) if stats else 0
        out["current_units"] = int(stats["current_units"]) if stats else 0
        out["is_extra_load"] = bool(stats["is_extra_load"]) if stats else False
        results.append(out)
    return results


@app.post("/api/instructors", response_model=InstructorResponse, status_code=status.HTTP_201_CREATED)
async def create_instructor(
    payload: InstructorCreate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    doc = payload.model_dump()
    try:
        res = await db["instructors"].insert_one(doc)
    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Instructor '{payload.instructor_id}' already exists.",
        )
    doc["_id"] = res.inserted_id
    out = serialize_doc(doc)
    out["max_regular_units"] = out["max_regular_loads"] * 3
    return out


@app.patch("/api/instructors/{instructor_id}", response_model=InstructorResponse)
async def update_instructor(
    instructor_id: str,
    payload: InstructorUpdate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    existing = await db["instructors"].find_one({"instructor_id": instructor_id})
    if not existing:
        raise HTTPException(status_code=404, detail=f"Instructor '{instructor_id}' not found.")

    merged = serialize_doc(existing)
    merged.pop("id", None)
    updates = payload.model_dump(exclude_unset=True)
    merged.update(updates)

    # Re-validate full instructor invariants (e.g. Part-Time cap <= 5, allow_extra_load=False)
    validated = InstructorCreate(**merged).model_dump()
    await db["instructors"].replace_one({"instructor_id": instructor_id}, validated)
    validated["id"] = str(existing["_id"])
    validated["max_regular_units"] = validated["max_regular_loads"] * 3
    return validated


@app.delete("/api/instructors/{instructor_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_instructor(
    instructor_id: str,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    res = await db["instructors"].delete_one({"instructor_id": instructor_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail=f"Instructor '{instructor_id}' not found.")


# ---------------------------------------------------------------------------
# Master Data CRUD: Rooms
# ---------------------------------------------------------------------------


@app.get("/api/rooms", response_model=list[RoomResponse])
async def list_rooms(
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER", "INSTRUCTOR")),
):
    db = db_manager.get_db()
    docs = await db["rooms"].find({}).sort("room_code", 1).to_list(length=None)
    return [serialize_doc(d) for d in docs]


@app.post("/api/rooms", response_model=RoomResponse, status_code=status.HTTP_201_CREATED)
async def create_room(
    payload: RoomCreate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    doc = payload.model_dump()
    try:
        res = await db["rooms"].insert_one(doc)
    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Room '{payload.room_code}' already exists.",
        )
    doc["_id"] = res.inserted_id
    return serialize_doc(doc)


@app.patch("/api/rooms/{room_code}", response_model=RoomResponse)
async def update_room(
    room_code: str,
    payload: RoomUpdate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    code = room_code.strip().upper()
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No update fields supplied.")
    res = await db["rooms"].find_one_and_update(
        {"room_code": code}, {"$set": updates}, return_document=True
    )
    if not res:
        raise HTTPException(status_code=404, detail=f"Room '{code}' not found.")
    return serialize_doc(res)


@app.delete("/api/rooms/{room_code}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_room(
    room_code: str,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    code = room_code.strip().upper()
    res = await db["rooms"].delete_one({"room_code": code})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail=f"Room '{code}' not found.")


# ---------------------------------------------------------------------------
# Master Data CRUD: Subjects
# ---------------------------------------------------------------------------


@app.get("/api/subjects", response_model=list[SubjectResponse])
async def list_subjects(
    subject_area: Optional[str] = Query(default=None),
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER", "INSTRUCTOR")),
):
    db = db_manager.get_db()
    docs = await db["subjects"].find({}).sort("subject_code", 1).to_list(length=None)
    normalized = [serialize_doc(_normalize_subject_doc(d)) for d in docs]
    if subject_area:
        target = subject_area.strip().lower()
        normalized = [d for d in normalized if str(d.get("subject_area", "")).lower() == target]
    return normalized


@app.post("/api/subjects", response_model=SubjectResponse, status_code=status.HTTP_201_CREATED)
async def create_subject(
    payload: SubjectCreate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    doc = payload.model_dump()
    try:
        res = await db["subjects"].insert_one(doc)
    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Subject '{payload.subject_code}' already exists.",
        )
    doc["_id"] = res.inserted_id
    return serialize_doc(doc)


@app.patch("/api/subjects/{subject_code}", response_model=SubjectResponse)
async def update_subject(
    subject_code: str,
    payload: SubjectUpdate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    code = subject_code.strip().upper()
    existing = await db["subjects"].find_one({"subject_code": code})
    if not existing:
        raise HTTPException(status_code=404, detail=f"Subject '{code}' not found.")

    merged = serialize_doc(_normalize_subject_doc(existing))
    merged.pop("id", None)
    merged.pop("program", None)
    merged.update(payload.model_dump(exclude_unset=True))
    validated = SubjectCreate(**merged).model_dump()
    await db["subjects"].replace_one({"subject_code": code}, validated)
    validated["id"] = str(existing["_id"])
    return validated


@app.delete("/api/subjects/{subject_code}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_subject(
    subject_code: str,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    code = subject_code.strip().upper()
    res = await db["subjects"].delete_one({"subject_code": code})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail=f"Subject '{code}' not found.")


# ---------------------------------------------------------------------------
# Master Data CRUD: Semesters
# ---------------------------------------------------------------------------


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _strip_mongo_id(doc: dict[str, Any]) -> dict[str, Any]:
    cleaned = dict(doc)
    cleaned.pop("_id", None)
    return cleaned


@app.get("/api/semesters", response_model=list[SemesterResponse])
async def list_semesters(
    current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER", "INSTRUCTOR")),
):
    db = db_manager.get_db()
    sem_query: dict[str, Any] = {}
    if current_user["role"] == "INSTRUCTOR":
        sem_query["status"] = "Finalized"
    docs = await db["semesters"].find(sem_query).sort("academic_year", -1).to_list(length=None)
    block_counts_raw = await db["schedule_blocks"].aggregate(
        [{"$group": {"_id": "$semester_id", "count": {"$sum": 1}}}]
    ).to_list(length=None)
    offering_counts_raw = await db["section_offerings"].aggregate(
        [{"$group": {"_id": "$semester_id", "count": {"$sum": 1}}}]
    ).to_list(length=None)
    block_counts = {r["_id"]: int(r["count"]) for r in block_counts_raw}
    offering_counts = {r["_id"]: int(r["count"]) for r in offering_counts_raw}

    results = []
    for d in docs:
        item = serialize_doc(d)
        sid = item["semester_id"]
        item["block_count"] = block_counts.get(sid, 0)
        item["offering_count"] = offering_counts.get(sid, 0)
        results.append(item)
    return results


@app.post("/api/semesters", response_model=SemesterResponse, status_code=status.HTTP_201_CREATED)
async def create_semester(
    payload: SemesterCreate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    now = utc_now()
    doc = payload.model_dump()
    doc["created_at"] = now
    doc["updated_at"] = now
    try:
        res = await db["semesters"].insert_one(doc)
    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Semester '{payload.semester_id}' already exists.",
        )
    doc["_id"] = res.inserted_id
    out = serialize_doc(doc)
    out["block_count"] = 0
    out["offering_count"] = 0
    return out


@app.patch("/api/semesters/{semester_id}", response_model=SemesterResponse)
async def update_semester(
    semester_id: str,
    payload: SemesterUpdate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No update fields supplied.")
    updates["updated_at"] = utc_now()
    res = await db["semesters"].find_one_and_update(
        {"semester_id": semester_id}, {"$set": updates}, return_document=True
    )
    if not res:
        raise HTTPException(status_code=404, detail=f"Semester '{semester_id}' not found.")
    out = serialize_doc(res)
    out["block_count"] = await db["schedule_blocks"].count_documents({"semester_id": semester_id})
    out["offering_count"] = await db["section_offerings"].count_documents({"semester_id": semester_id})
    return out


@app.delete("/api/semesters/{semester_id}", response_model=TrashMoveResponse)
async def delete_semester(
    semester_id: str,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    """
    Soft-delete a semester schedule by snapshotting its metadata, section offerings,
    and schedule blocks into `schedule_trash` for 7 days, then removing it from active
    collections.
    """
    db = db_manager.get_db()
    sem_doc = await db["semesters"].find_one({"semester_id": semester_id})
    if not sem_doc:
        raise HTTPException(status_code=404, detail=f"Semester '{semester_id}' not found.")

    offerings = await db["section_offerings"].find({"semester_id": semester_id}).to_list(length=None)
    blocks = await db["schedule_blocks"].find({"semester_id": semester_id}).to_list(length=None)

    now = utc_now()
    expires_at = now + timedelta(days=7)
    trash_id = f"TRASH-{uuid.uuid4().hex[:12].upper()}"

    trash_doc = {
        "trash_id": trash_id,
        "semester_id": semester_id,
        "academic_year": sem_doc["academic_year"],
        "semester": sem_doc["semester"],
        "status": sem_doc["status"],
        "semester_doc": _strip_mongo_id(sem_doc),
        "offerings": [_strip_mongo_id(o) for o in offerings],
        "blocks": [_strip_mongo_id(b) for b in blocks],
        "deleted_at": now,
        "expires_at": expires_at,
    }

    await db["schedule_trash"].insert_one(trash_doc)
    await db["semesters"].delete_one({"semester_id": semester_id})
    await db["section_offerings"].delete_many({"semester_id": semester_id})
    await db["schedule_blocks"].delete_many({"semester_id": semester_id})

    return TrashMoveResponse(
        trash_id=trash_id,
        semester_id=semester_id,
        expires_at=expires_at,
        message=(
            f"Moved AY {sem_doc['academic_year']} · {sem_doc['semester']} ({len(blocks)} blocks) "
            "to Trash. It will be permanently deleted in 7 days unless restored."
        ),
    )


# ---------------------------------------------------------------------------
# Schedule Trash Endpoints (7-Day Retention & Restore)
# ---------------------------------------------------------------------------


@app.get("/api/trash", response_model=list[TrashedScheduleSummary])
async def list_trashed_schedules(
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    """Purge expired trash snapshots (`expires_at <= now`) and return active trash items."""
    db = db_manager.get_db()
    now = utc_now()
    await db["schedule_trash"].delete_many({"expires_at": {"$lte": now}})

    docs = await db["schedule_trash"].find({"expires_at": {"$gt": now}}).sort("deleted_at", -1).to_list(length=None)
    results: list[TrashedScheduleSummary] = []
    for doc in docs:
        deleted_at = _ensure_utc(doc["deleted_at"])
        expires_at = _ensure_utc(doc["expires_at"])
        remaining_secs = (expires_at - now).total_seconds()
        if remaining_secs <= 0:
            continue
        days_remaining = max(1, math.ceil(remaining_secs / 86400))
        results.append(
            TrashedScheduleSummary(
                trash_id=doc["trash_id"],
                semester_id=doc["semester_id"],
                academic_year=doc["academic_year"],
                semester=doc["semester"],
                status=doc["status"],
                deleted_at=deleted_at,
                expires_at=expires_at,
                days_remaining=days_remaining,
                block_count=len(doc.get("blocks") or []),
                offering_count=len(doc.get("offerings") or []),
            )
        )
    return results


@app.post("/api/trash/{trash_id}/restore", response_model=TrashRestoreResponse)
async def restore_trashed_schedule(
    trash_id: str,
    target_semester_id: Optional[str] = Query(default=None),
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    """
    Restore a trashed schedule snapshot so that it replaces the current active class
    schedule (`target_semester_id`). If no active target semester exists, restores the
    original semester document as the active schedule. Removes the entry from `schedule_trash`.
    """
    db = db_manager.get_db()
    now = utc_now()
    await db["schedule_trash"].delete_many({"expires_at": {"$lte": now}})

    trash_doc = await db["schedule_trash"].find_one({"trash_id": trash_id})
    if not trash_doc:
        raise HTTPException(
            status_code=404,
            detail="Trashed schedule not found or has already expired.",
        )

    expires_at = _ensure_utc(trash_doc["expires_at"])
    if expires_at <= now:
        await db["schedule_trash"].delete_one({"trash_id": trash_id})
        raise HTTPException(status_code=410, detail="Trashed schedule has expired and was purged.")

    target_sem_doc = None
    if target_semester_id:
        target_sem_doc = await db["semesters"].find_one({"semester_id": target_semester_id})

    restored_from_id = trash_doc["semester_id"]
    raw_offerings: list[dict[str, Any]] = [
        _strip_mongo_id(o) for o in (trash_doc.get("offerings") or [])
    ]
    raw_blocks: list[dict[str, Any]] = [
        _strip_mongo_id(b) for b in (trash_doc.get("blocks") or [])
    ]

    if target_sem_doc is not None:
        dest_semester_id = target_sem_doc["semester_id"]
    else:
        # No active target semester exists — re-create the original semester record
        dest_semester_id = restored_from_id
        sem_payload = _strip_mongo_id(trash_doc.get("semester_doc") or {})
        sem_payload.setdefault("semester_id", dest_semester_id)
        sem_payload.setdefault("academic_year", trash_doc["academic_year"])
        sem_payload.setdefault("semester", trash_doc["semester"])
        sem_payload.setdefault("status", trash_doc["status"])
        sem_payload["updated_at"] = now
        sem_payload.setdefault("created_at", now)
        await db["semesters"].replace_one(
            {"semester_id": dest_semester_id}, sem_payload, upsert=True
        )
        target_sem_doc = await db["semesters"].find_one({"semester_id": dest_semester_id})

    # Re-bind restored offerings & blocks to `dest_semester_id` with collision-free IDs
    offering_id_map: dict[str, str] = {}
    prepared_offerings: list[dict[str, Any]] = []
    for off in raw_offerings:
        old_oid = off["offering_id"]
        if dest_semester_id != restored_from_id:
            suffix = uuid.uuid4().hex[:6].upper()
            new_oid = f"OFF-{dest_semester_id}-{off['program']}{off['year_level']}{off['section']}-{off['subject_code']}-{suffix}"
            new_oid = re.sub(r"[^A-Za-z0-9_-]", "", new_oid)[:64]
        else:
            new_oid = old_oid
        offering_id_map[old_oid] = new_oid
        prepared_offerings.append(
            {
                **off,
                "offering_id": new_oid,
                "semester_id": dest_semester_id,
            }
        )

    prepared_blocks: list[dict[str, Any]] = []
    for blk in raw_blocks:
        old_bid = blk["block_id"]
        if dest_semester_id != restored_from_id:
            subj_prefix = (blk.get("subject_codes") or ["BLK"])[0]
            new_bid = f"BLK-{dest_semester_id}-{subj_prefix}-{uuid.uuid4().hex[:8].upper()}"
            new_bid = re.sub(r"[^A-Za-z0-9_-]", "", new_bid)[:64]
        else:
            new_bid = old_bid
        remapped_offs = [offering_id_map.get(oid, oid) for oid in (blk.get("offering_ids") or [])]
        prepared_blocks.append(
            {
                **blk,
                "block_id": new_bid,
                "semester_id": dest_semester_id,
                "offering_ids": remapped_offs,
            }
        )

    instructors, rooms, subjects = await _load_master_data()
    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}
    ins_by_id = {i["instructor_id"]: i for i in instructors}
    tag_extra_load_blocks(prepared_blocks, subjects_by_code, ins_by_id)
    conflicts = validate_schedule(prepared_blocks, instructors, rooms, subjects)
    hard_conflict_count = sum(1 for c in conflicts if c.severity in ("CRITICAL", "HIGH"))

    # Replace destination active schedule and remove the trash snapshot
    await db["section_offerings"].delete_many({"semester_id": dest_semester_id})
    if prepared_offerings:
        await db["section_offerings"].insert_many([dict(o) for o in prepared_offerings])

    await db["schedule_blocks"].delete_many({"semester_id": dest_semester_id})
    if prepared_blocks:
        await db["schedule_blocks"].insert_many([dict(b) for b in prepared_blocks])

    await db["semesters"].update_one(
        {"semester_id": dest_semester_id},
        {"$set": {"updated_at": now, "conflict_count": hard_conflict_count}},
    )
    await db["schedule_trash"].delete_one({"trash_id": trash_id})

    updated_sem = await db["semesters"].find_one({"semester_id": dest_semester_id})
    sem_response = serialize_doc(updated_sem or target_sem_doc)
    sem_response["block_count"] = len(prepared_blocks)
    sem_response["offering_count"] = len(prepared_offerings)

    return TrashRestoreResponse(
        semester=SemesterResponse(**sem_response),
        restored_from_semester_id=restored_from_id,
        block_count=len(prepared_blocks),
        offering_count=len(prepared_offerings),
        conflict_count=hard_conflict_count,
        message=(
            f"Restored AY {trash_doc['academic_year']} · {trash_doc['semester']} "
            f"({len(prepared_blocks)} blocks) onto {dest_semester_id}."
        ),
    )


@app.delete("/api/trash/{trash_id}", status_code=status.HTTP_204_NO_CONTENT)
async def permanently_delete_trash(
    trash_id: str,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    """Permanently delete a trashed schedule snapshot immediately."""
    db = db_manager.get_db()
    res = await db["schedule_trash"].delete_one({"trash_id": trash_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail=f"Trashed schedule '{trash_id}' not found.")


# ---------------------------------------------------------------------------
# Master Data CRUD: Section Offerings & CSV Import
# ---------------------------------------------------------------------------


@app.get("/api/offerings", response_model=list[SectionOfferingResponse])
async def list_offerings(
    semester_id: Optional[str] = Query(default=None),
    program: Optional[str] = Query(default=None),
    year_level: Optional[int] = Query(default=None, ge=1, le=4),
    section: Optional[str] = Query(default=None),
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    filt: dict[str, Any] = {}
    if semester_id:
        filt["semester_id"] = semester_id
    if program:
        filt["program"] = program.strip().upper()
    if year_level is not None:
        filt["year_level"] = year_level
    if section:
        filt["section"] = section.strip().upper()

    docs = (
        await db["section_offerings"]
        .find(filt)
        .sort([("program", 1), ("year_level", 1), ("section", 1), ("subject_code", 1)])
        .to_list(length=None)
    )
    return [serialize_doc(d) for d in docs]


@app.post("/api/offerings", response_model=SectionOfferingResponse, status_code=status.HTTP_201_CREATED)
async def create_offering(
    payload: SectionOfferingCreate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    await _ensure_semester_exists(payload.semester_id)
    doc = payload.model_dump()
    try:
        res = await db["section_offerings"].insert_one(doc)
    except DuplicateKeyError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Offering '{payload.offering_id}' already exists.",
        )
    doc["_id"] = res.inserted_id
    return serialize_doc(doc)


@app.patch("/api/offerings/{offering_id}", response_model=SectionOfferingResponse)
async def update_offering(
    offering_id: str,
    payload: SectionOfferingUpdate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    existing = await db["section_offerings"].find_one({"offering_id": offering_id})
    if not existing:
        raise HTTPException(status_code=404, detail=f"Offering '{offering_id}' not found.")

    merged = serialize_doc(existing)
    merged.pop("id", None)
    merged.update(payload.model_dump(exclude_unset=True))
    merged["section_code"] = f"{merged['program']} {merged['year_level']}-{merged['section']}"
    validated = SectionOfferingCreate(**merged).model_dump()
    await db["section_offerings"].replace_one({"offering_id": offering_id}, validated)
    validated["id"] = str(existing["_id"])
    return validated


@app.delete("/api/offerings/{offering_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_offering(
    offering_id: str,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    db = db_manager.get_db()
    res = await db["section_offerings"].delete_one({"offering_id": offering_id})
    if res.deleted_count == 0:
        raise HTTPException(status_code=404, detail=f"Offering '{offering_id}' not found.")


_YEAR_LEVEL_MAP: dict[str, int] = {
    "first year": 1,
    "1st year": 1,
    "1": 1,
    "second year": 2,
    "2nd year": 2,
    "2": 2,
    "third year": 3,
    "3rd year": 3,
    "3": 3,
    "fourth year": 4,
    "4th year": 4,
    "4": 4,
}

_SECTION_CODE_RE = re.compile(r"^(BSCS|BSIT)\s+(\d+)-([A-Z])$", re.IGNORECASE)


def _normalize_csv_header(name: str) -> str:
    return re.sub(r"[\s_]+", "_", name.strip().lower())


def _parse_year_level(raw: str) -> Optional[int]:
    key = re.sub(r"\s+", " ", raw.strip().lower())
    return _YEAR_LEVEL_MAP.get(key)


@app.post("/api/import/offerings-csv")
async def import_offerings_csv(
    semester_id: str = Query(..., min_length=3, max_length=48),
    file: UploadFile = File(...),
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
) -> dict[str, Any]:
    """
    Import section offerings from a CSV file using the approved 7-column format:
      Year Level,Subject Code,Description,Section Code,Lec,Lab,Units
    Optional columns (if present):
      Enrollee Size, Is Locked, Merge Group ID, Offering ID
    Auto-upserts every subject into the `subjects` collection so offerings never
    require pre-existing Master Data entries before import.
    """
    await _ensure_semester_exists(semester_id)

    raw_bytes = await file.read(MAX_CSV_UPLOAD_BYTES + 1)
    if len(raw_bytes) > MAX_CSV_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="CSV upload exceeds 5 MB maximum size.",
        )

    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="CSV file must be valid UTF-8 text.")

    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise HTTPException(status_code=400, detail="CSV file has no header row.")

    required_cols = {
        "year_level",
        "subject_code",
        "description",
        "section_code",
        "lec",
        "lab",
        "units",
    }
    present_cols = {_normalize_csv_header(c) for c in reader.fieldnames if c}
    missing = required_cols - present_cols
    if missing:
        friendly_names = {
            "year_level": "Year Level",
            "subject_code": "Subject Code",
            "description": "Description",
            "section_code": "Section Code",
            "lec": "Lec",
            "lab": "Lab",
            "units": "Units",
        }
        missing_display = ", ".join(friendly_names[c] for c in sorted(missing))
        raise HTTPException(
            status_code=400,
            detail=f"CSV missing required column(s): {missing_display}.",
        )

    db = db_manager.get_db()
    existing_subjects_list = await db["subjects"].find().to_list(length=None)
    existing_subjects: dict[str, dict[str, Any]] = {
        s["subject_code"].upper(): s for s in existing_subjects_list
    }

    inserted = 0
    updated = 0
    subjects_upserted = 0
    errors: list[dict[str, Any]] = []

    for row_num, raw_row in enumerate(reader, start=2):
        row = {
            _normalize_csv_header(k): (v.strip() if isinstance(v, str) else "")
            for k, v in raw_row.items()
            if k
        }
        # Skip completely blank trailing lines
        if not any(row.values()):
            continue

        try:
            subj = row["subject_code"].upper()
            description = row["description"]
            section_code_raw = row["section_code"]
            if not subj:
                raise ValueError("Subject Code is required.")
            if not description:
                raise ValueError("Description is required.")

            sec_match = _SECTION_CODE_RE.match(section_code_raw)
            if not sec_match:
                raise ValueError(
                    f"Invalid Section Code '{section_code_raw}'. Expected format like 'BSCS 1-A' or 'BSIT 2-B'."
                )
            prog = sec_match.group(1).upper()
            sec_year = int(sec_match.group(2))
            sec = sec_match.group(3).upper()

            parsed_yl = _parse_year_level(row["year_level"])
            yl = parsed_yl if parsed_yl is not None else sec_year

            lec_units = int(row["lec"])
            lab_units = int(row["lab"])
            total_units = int(row["units"])

            raw_enrollee = row.get("enrollee_size", "")
            enrollee_size: Optional[int] = int(raw_enrollee) if raw_enrollee != "" else None
            is_locked = row.get("is_locked", "false").lower() in ("true", "1", "yes")
            mg = row.get("merge_group_id") or None

            # Auto-upsert subject into master `subjects` collection
            requires_lab = lab_units > 0
            is_pe_or_gym = (not requires_lab) and (
                subj.startswith("PAF") or "PATHFIT" in description.upper()
            )
            weekly_hours = 5 if lab_units > 0 else (2 if total_units == 2 else 3)

            prev_subj = existing_subjects.get(subj)
            if prev_subj and prev_subj.get("subject_area") in SUBJECT_AREAS:
                subj_area = prev_subj["subject_area"]
            else:
                subj_area = infer_subject_area(subj, description)
            mergeable_eq = list(prev_subj.get("mergeable_equivalents") or []) if prev_subj else []

            subj_model = SubjectCreate(
                subject_code=subj,
                subject_name=description,
                subject_area=subj_area,  # type: ignore[arg-type]
                lec_units=lec_units,
                lab_units=lab_units,
                total_units=total_units,
                weekly_hours=weekly_hours,  # type: ignore[arg-type]
                requires_lab=requires_lab,
                is_pe_or_gym=is_pe_or_gym,
                mergeable_equivalents=mergeable_eq,
            )
            subj_doc = subj_model.model_dump()
            await db["subjects"].replace_one(
                {"subject_code": subj_doc["subject_code"]}, subj_doc, upsert=True
            )
            existing_subjects[subj] = subj_doc
            subjects_upserted += 1

            off_id = row.get("offering_id") or f"OFF-{semester_id}-{prog}{yl}{sec}-{subj}"
            off_id = re.sub(r"[^A-Za-z0-9_-]", "", off_id)

            model_obj = SectionOfferingCreate(
                offering_id=off_id,
                semester_id=semester_id,
                subject_code=subj,
                program=prog,  # type: ignore[arg-type]
                year_level=yl,
                section=sec,  # type: ignore[arg-type]
                section_code=f"{prog} {yl}-{sec}",
                enrollee_size=enrollee_size,
                is_locked=is_locked,
                merge_group_id=mg,
            )
            doc = model_obj.model_dump()
            res = await db["section_offerings"].replace_one(
                {"offering_id": doc["offering_id"]}, doc, upsert=True
            )
            if res.upserted_id is not None:
                inserted += 1
            else:
                updated += 1
        except Exception as exc:
            errors.append({"row": row_num, "error": str(exc)})

    return {
        "semester_id": semester_id,
        "inserted": inserted,
        "updated": updated,
        "subjects_upserted": subjects_upserted,
        "errors": errors,
    }


# ---------------------------------------------------------------------------
# Scheduling Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/schedules/{semester_id}", response_model=ScheduleListResponse)
async def get_schedule(
    semester_id: str,
    program: Optional[str] = Query(default=None),
    year_level: Optional[int] = Query(default=None, ge=1, le=4),
    section: Optional[str] = Query(default=None),
    instructor_id: Optional[str] = Query(default=None),
    day_pattern: Optional[DayPattern] = Query(default=None),
    current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER", "INSTRUCTOR")),
):
    sem_doc = await _ensure_semester_exists(semester_id)
    if current_user["role"] == "INSTRUCTOR" and sem_doc.get("status") != "Finalized":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Instructors can only view Finalized schedules.",
        )
    db = db_manager.get_db()
    all_blocks = await db["schedule_blocks"].find({"semester_id": semester_id}).to_list(length=None)
    instructors, rooms, subjects = await _load_master_data()

    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}
    ins_by_id = {i["instructor_id"]: i for i in instructors}

    tag_extra_load_blocks(all_blocks, subjects_by_code, ins_by_id)
    conflicts = validate_schedule(all_blocks, instructors, rooms, subjects)
    instructor_loads = compute_instructor_loads(all_blocks, subjects_by_code, ins_by_id)

    # Apply optional view filters (conflicts & instructor loads are always computed across full semester)
    filtered: list[dict[str, Any]] = []
    prog_upper = program.strip().upper() if program else None
    sec_upper = section.strip().upper() if section else None

    for blk in all_blocks:
        if instructor_id and blk["instructor_id"] != instructor_id:
            continue
        if day_pattern and blk["day_pattern"] != day_pattern:
            continue

        sec_codes: list[str] = blk.get("section_codes") or []
        if prog_upper or year_level is not None or sec_upper:
            matched_section = False
            for sc in sec_codes:
                # Format: "BSCS 2-A"
                parts = sc.split()
                if len(parts) != 2 or "-" not in parts[1]:
                    continue
                sc_prog = parts[0].upper()
                yl_str, sc_sec = parts[1].split("-", 1)
                if prog_upper and sc_prog != prog_upper:
                    continue
                if year_level is not None and yl_str != str(year_level):
                    continue
                if sec_upper and sc_sec.upper() != sec_upper:
                    continue
                matched_section = True
                break
            if not matched_section:
                continue

        filtered.append(serialize_doc(blk))

    filtered.sort(key=lambda b: (b["day_pattern"], b["start_slot"], b["room_code"]))
    return ScheduleListResponse(
        semester_id=semester_id,
        blocks=filtered,
        conflicts=conflicts,
        instructor_loads=instructor_loads,
    )


@app.post("/api/schedules/{semester_id}/generate", response_model=GenerateScheduleResponse)
async def run_schedule_generator(
    semester_id: str,
    payload: GenerateScheduleRequest = GenerateScheduleRequest(),
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    await _ensure_semester_exists(semester_id)
    db = db_manager.get_db()

    offerings = await db["section_offerings"].find({"semester_id": semester_id}).to_list(length=None)
    if not offerings:
        raise HTTPException(
            status_code=400,
            detail=f"No section offerings found for semester '{semester_id}'. Import or seed offerings first.",
        )

    existing_blocks = await db["schedule_blocks"].find({"semester_id": semester_id}).to_list(length=None)
    instructors, rooms, subjects = await _load_master_data()

    max_time = (
        payload.max_time_seconds
        if payload.max_time_seconds is not None
        else SOLVER_MAX_TIME_SECONDS
    )

    try:
        result = await asyncio.to_thread(
            generate_schedule,
            semester_id,
            offerings,
            existing_blocks,
            instructors,
            rooms,
            subjects,
            payload.enable_auto_merge,
            payload.low_enrollment_threshold,
            max_time,
            SOLVER_NUM_WORKERS,
        )
    except SolverInfeasibleError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))

    # Persist: keep locked blocks untouched; replace unlocked blocks atomically
    await db["schedule_blocks"].delete_many({"semester_id": semester_id, "is_locked": {"$ne": True}})
    new_unlocked = [dict(b) for b in result["blocks"] if not b.get("is_locked")]
    if new_unlocked:
        await db["schedule_blocks"].insert_many(new_unlocked)

    # Refresh persisted extra-load flags on locked blocks too
    for locked_blk in result["blocks"]:
        if locked_blk.get("is_locked"):
            await db["schedule_blocks"].update_one(
                {"block_id": locked_blk["block_id"]},
                {"$set": {"is_extra_load": bool(locked_blk.get("is_extra_load", False))}},
            )

    await db["semesters"].update_one(
        {"semester_id": semester_id}, {"$set": {"updated_at": utc_now()}}
    )

    saved_blocks = await db["schedule_blocks"].find({"semester_id": semester_id}).to_list(length=None)
    saved_blocks.sort(key=lambda b: (b["day_pattern"], b["start_slot"], b["room_code"]))
    return GenerateScheduleResponse(
        semester_id=semester_id,
        blocks=[serialize_doc(b) for b in saved_blocks],
        conflicts=result["conflicts"],
        metrics=result["metrics"],
        resolution_log=result["resolution_log"],
    )


@app.post(
    "/api/schedules/{semester_id}/blocks",
    response_model=ScheduleMutationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_schedule_block(
    semester_id: str,
    payload: ScheduleBlockCreate,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    await _ensure_semester_exists(semester_id)
    db = db_manager.get_db()

    block_id = f"BLK-{semester_id}-MAN-{uuid.uuid4().hex[:8].upper()}"
    block_model = ScheduleBlockBase(
        block_id=block_id,
        semester_id=semester_id,
        **payload.model_dump(),
    )
    doc = block_model.model_dump()
    res = await db["schedule_blocks"].insert_one(doc)
    doc["_id"] = res.inserted_id

    all_blocks = await db["schedule_blocks"].find({"semester_id": semester_id}).to_list(length=None)
    instructors, rooms, subjects = await _load_master_data()
    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}
    ins_by_id = {i["instructor_id"]: i for i in instructors}

    tag_extra_load_blocks(all_blocks, subjects_by_code, ins_by_id)
    conflicts = validate_schedule(all_blocks, instructors, rooms, subjects)

    created_doc = next((b for b in all_blocks if b["block_id"] == block_id), doc)
    return ScheduleMutationResponse(
        block=serialize_doc(created_doc),
        conflicts=conflicts,
        has_conflicts=any(c.severity in ("CRITICAL", "HIGH") for c in conflicts),
    )


@app.patch(
    "/api/schedules/{semester_id}/blocks/{block_id}",
    response_model=ScheduleMutationResponse,
)
async def update_schedule_block(
    semester_id: str,
    block_id: str,
    payload: ScheduleBlockPatch,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    await _ensure_semester_exists(semester_id)
    db = db_manager.get_db()

    existing = await db["schedule_blocks"].find_one(
        {"semester_id": semester_id, "block_id": block_id}
    )
    if not existing:
        raise HTTPException(status_code=404, detail=f"Schedule block '{block_id}' not found.")

    updates = payload.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No update fields supplied.")

    # Enforce locked block immutability unless the caller is explicitly unlocking it
    currently_locked = bool(existing.get("is_locked", False))
    will_be_locked = bool(updates.get("is_locked", currently_locked))
    mutating_schedule_fields = bool(
        set(updates.keys()) & {"instructor_id", "room_code", "day_pattern", "start_slot", "end_slot", "combined_enrollee_size"}
    )
    if currently_locked and will_be_locked and mutating_schedule_fields:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This schedule block is locked. Unlock it before modifying time, room, or instructor.",
        )

    merged = serialize_doc(existing)
    merged.pop("id", None)
    merged.update(updates)
    if mutating_schedule_fields and "source" not in updates:
        merged["source"] = "MANUAL_OVERRIDE"
    if will_be_locked and "source" not in updates and not mutating_schedule_fields:
        merged["source"] = "LOCKED"

    # Auto-adjust end_slot if day_pattern or start_slot changed without explicit end_slot
    if ("day_pattern" in updates or "start_slot" in updates) and "end_slot" not in updates:
        subjects = await db["subjects"].find(
            {"subject_code": {"$in": merged["subject_codes"]}}
        ).to_list(length=None)
        if subjects:
            weekly_hrs = max(int(s["weekly_hours"]) for s in subjects)
            expected_dur = get_duration_slots(merged["day_pattern"], weekly_hrs)
            if expected_dur is not None:
                merged["end_slot"] = min(28, int(merged["start_slot"]) + expected_dur)

    validated = ScheduleBlockBase(**merged).model_dump()
    await db["schedule_blocks"].replace_one(
        {"semester_id": semester_id, "block_id": block_id}, validated
    )

    all_blocks = await db["schedule_blocks"].find({"semester_id": semester_id}).to_list(length=None)
    instructors, rooms, subjects = await _load_master_data()
    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}
    ins_by_id = {i["instructor_id"]: i for i in instructors}

    tag_extra_load_blocks(all_blocks, subjects_by_code, ins_by_id)
    conflicts = validate_schedule(all_blocks, instructors, rooms, subjects)

    updated_doc = next((b for b in all_blocks if b["block_id"] == block_id), validated)
    return ScheduleMutationResponse(
        block=serialize_doc(updated_doc),
        conflicts=conflicts,
        has_conflicts=any(c.severity in ("CRITICAL", "HIGH") for c in conflicts),
    )


@app.delete(
    "/api/schedules/{semester_id}/blocks/{block_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_schedule_block(
    semester_id: str,
    block_id: str,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    await _ensure_semester_exists(semester_id)
    db = db_manager.get_db()
    existing = await db["schedule_blocks"].find_one(
        {"semester_id": semester_id, "block_id": block_id}
    )
    if not existing:
        raise HTTPException(status_code=404, detail=f"Schedule block '{block_id}' not found.")
    if existing.get("is_locked"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot delete a locked schedule block. Unlock it first.",
        )
    await db["schedule_blocks"].delete_one({"semester_id": semester_id, "block_id": block_id})


@app.post("/api/schedules/{semester_id}/merge", response_model=ScheduleMutationResponse)
async def merge_schedule_blocks(
    semester_id: str,
    payload: MergeBlocksRequest,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    """
    Merge 2+ existing unlocked schedule blocks (or unscheduled offerings) into a single
    shared schedule block (PATHFIT_SHARED or LOW_ENROLLMENT_MERGE), validating room capacity
    and real-time conflicts.
    """
    await _ensure_semester_exists(semester_id)
    db = db_manager.get_db()
    instructors, rooms, subjects = await _load_master_data()
    rooms_by_code = {r["room_code"].upper(): r for r in rooms}
    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}
    ins_by_id = {i["instructor_id"]: i for i in instructors}

    if len(payload.block_ids) >= 2:
        blocks_to_merge = await db["schedule_blocks"].find(
            {"semester_id": semester_id, "block_id": {"$in": payload.block_ids}}
        ).to_list(length=None)
        if len(blocks_to_merge) < 2:
            raise HTTPException(status_code=404, detail="At least 2 matching blocks are required to merge.")
        if any(b.get("is_locked") for b in blocks_to_merge):
            raise HTTPException(
                status_code=409,
                detail="Cannot merge locked blocks. Unlock them first.",
            )

        anchor = blocks_to_merge[0]
        offering_ids = list(dict.fromkeys(oid for b in blocks_to_merge for oid in b["offering_ids"]))
        subject_codes = list(dict.fromkeys(sc for b in blocks_to_merge for sc in b["subject_codes"]))
        section_codes = list(dict.fromkeys(sc for b in blocks_to_merge for sc in b["section_codes"]))
        known_sizes = [
            int(b["combined_enrollee_size"])
            for b in blocks_to_merge
            if b.get("combined_enrollee_size") is not None
        ]
        combined_size: Optional[int] = sum(known_sizes) if known_sizes else None

        room_code = (payload.room_code or anchor["room_code"]).upper()
        instructor_id = payload.instructor_id or anchor["instructor_id"]
        day_pattern = payload.day_pattern or anchor["day_pattern"]
        start_slot = payload.start_slot if payload.start_slot is not None else int(anchor["start_slot"])
        end_slot = payload.end_slot if payload.end_slot is not None else int(anchor["end_slot"])

        room = rooms_by_code.get(room_code)
        if not room:
            raise HTTPException(status_code=400, detail=f"Room '{room_code}' not found.")
        if combined_size is not None and combined_size > int(room["student_capacity"]):
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Combined enrollee size ({combined_size}) exceeds "
                    f"{room_code} capacity ({room['student_capacity']})."
                ),
            )

        merged_block_id = f"BLK-{semester_id}-MRG-{uuid.uuid4().hex[:8].upper()}"
        merged_model = ScheduleBlockBase(
            block_id=merged_block_id,
            semester_id=semester_id,
            offering_ids=offering_ids,
            subject_codes=subject_codes,
            section_codes=section_codes,
            combined_enrollee_size=combined_size,
            instructor_id=instructor_id,
            room_code=room_code,
            day_pattern=day_pattern,
            start_slot=start_slot,
            end_slot=end_slot,
            is_locked=payload.is_locked,
            is_merged=True,
            merge_reason=payload.merge_reason,
            source="LOCKED" if payload.is_locked else "MANUAL_OVERRIDE",
        )

        await db["schedule_blocks"].delete_many(
            {"semester_id": semester_id, "block_id": {"$in": payload.block_ids}}
        )
        doc = merged_model.model_dump()
        res = await db["schedule_blocks"].insert_one(doc)
        doc["_id"] = res.inserted_id

    elif len(payload.offering_ids) >= 2:
        offs = await db["section_offerings"].find(
            {"semester_id": semester_id, "offering_id": {"$in": payload.offering_ids}}
        ).to_list(length=None)
        if len(offs) < 2:
            raise HTTPException(status_code=404, detail="At least 2 matching offerings are required to merge.")

        if not (payload.room_code and payload.instructor_id and payload.day_pattern and payload.start_slot is not None and payload.end_slot is not None):
            raise HTTPException(
                status_code=400,
                detail="Merging raw offerings requires room_code, instructor_id, day_pattern, start_slot, and end_slot.",
            )

        room_code = payload.room_code.upper()
        room = rooms_by_code.get(room_code)
        known_off_sizes = [
            int(o["enrollee_size"]) for o in offs if o.get("enrollee_size") is not None
        ]
        combined_size: Optional[int] = sum(known_off_sizes) if known_off_sizes else None
        if not room:
            raise HTTPException(status_code=400, detail=f"Room '{room_code}' not found.")
        if combined_size is not None and combined_size > int(room["student_capacity"]):
            raise HTTPException(
                status_code=422,
                detail=f"Room '{room_code}' cannot accommodate combined size of {combined_size} enrollees.",
            )

        merged_block_id = f"BLK-{semester_id}-MRG-{uuid.uuid4().hex[:8].upper()}"
        merged_model = ScheduleBlockBase(
            block_id=merged_block_id,
            semester_id=semester_id,
            offering_ids=[o["offering_id"] for o in offs],
            subject_codes=list(dict.fromkeys(o["subject_code"].upper() for o in offs)),
            section_codes=list(dict.fromkeys(o["section_code"] for o in offs)),
            combined_enrollee_size=combined_size,
            instructor_id=payload.instructor_id,
            room_code=room_code,
            day_pattern=payload.day_pattern,
            start_slot=payload.start_slot,
            end_slot=payload.end_slot,
            is_locked=payload.is_locked,
            is_merged=True,
            merge_reason=payload.merge_reason,
            source="LOCKED" if payload.is_locked else "MANUAL_OVERRIDE",
        )
        doc = merged_model.model_dump()
        res = await db["schedule_blocks"].insert_one(doc)
        doc["_id"] = res.inserted_id
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide at least 2 block_ids or 2 offering_ids to merge.",
        )

    all_blocks = await db["schedule_blocks"].find({"semester_id": semester_id}).to_list(length=None)
    tag_extra_load_blocks(all_blocks, subjects_by_code, ins_by_id)
    conflicts = validate_schedule(all_blocks, instructors, rooms, subjects)
    merged_doc = next((b for b in all_blocks if b["block_id"] == merged_block_id), doc)

    return ScheduleMutationResponse(
        block=serialize_doc(merged_doc),
        conflicts=conflicts,
        has_conflicts=any(c.severity in ("CRITICAL", "HIGH") for c in conflicts),
    )


def _normalize_draft_blocks(
    semester_id: str,
    raw_blocks: list[ScheduleBlockResponse | ScheduleBlockCreate],
) -> list[dict[str, Any]]:
    """
    Validate and normalize an incoming list of draft schedule blocks into canonical
    `ScheduleBlockBase` dictionaries bound to `semester_id`.
    """
    normalized: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for raw in raw_blocks:
        data = raw.model_dump()
        data.pop("id", None)
        block_id = data.get("block_id")
        if not block_id or block_id in seen_ids:
            block_id = f"BLK-{semester_id}-MAN-{uuid.uuid4().hex[:8].upper()}"
        seen_ids.add(block_id)
        data["block_id"] = block_id
        data["semester_id"] = semester_id
        validated = ScheduleBlockBase(**data).model_dump()
        normalized.append(validated)

    return normalized


@app.put("/api/schedules/{semester_id}/save", response_model=ScheduleSaveResponse)
async def save_schedule_draft(
    semester_id: str,
    payload: ScheduleSaveRequest,
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    """
    Atomically commit a full draft schedule for `semester_id` to MongoDB, validate
    all constraints, update semester metadata (`updated_at` and `conflict_count`),
    and return the committed blocks and conflicts.
    """
    await _ensure_semester_exists(semester_id)
    db = db_manager.get_db()

    normalized_blocks = _normalize_draft_blocks(semester_id, payload.blocks)
    instructors, rooms, subjects = await _load_master_data()
    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}
    ins_by_id = {i["instructor_id"]: i for i in instructors}

    tag_extra_load_blocks(normalized_blocks, subjects_by_code, ins_by_id)
    conflicts = validate_schedule(normalized_blocks, instructors, rooms, subjects)
    instructor_loads = compute_instructor_loads(normalized_blocks, subjects_by_code, ins_by_id)
    hard_conflict_count = sum(1 for c in conflicts if c.severity in ("CRITICAL", "HIGH"))

    docs_to_insert = [dict(b) for b in normalized_blocks]
    now = utc_now()

    async def _write_ops(session=None):
        await db["schedule_blocks"].delete_many({"semester_id": semester_id}, session=session)
        if docs_to_insert:
            await db["schedule_blocks"].insert_many(docs_to_insert, session=session)
        await db["semesters"].update_one(
            {"semester_id": semester_id},
            {"$set": {"updated_at": now, "conflict_count": hard_conflict_count}},
            session=session,
        )

    # Use a multi-document transaction on replica sets (MongoDB Atlas), with graceful fallback
    # for standalone local dev instances that do not support transactions.
    client = db.client
    try:
        async with await client.start_session() as session:
            async with session.start_transaction():
                await _write_ops(session=session)
    except Exception:
        await _write_ops(session=None)

    saved_docs = (
        await db["schedule_blocks"]
        .find({"semester_id": semester_id})
        .sort([("day_pattern", 1), ("start_slot", 1), ("room_code", 1)])
        .to_list(length=None)
    )
    return ScheduleSaveResponse(
        semester_id=semester_id,
        saved_count=len(saved_docs),
        conflicts=conflicts,
        blocks=[serialize_doc(b) for b in saved_docs],
        instructor_loads=instructor_loads,
    )


@app.post("/api/schedules/{semester_id}/validate", response_model=ScheduleValidateResponse)
async def validate_schedule_draft(
    semester_id: str,
    payload: ScheduleValidateRequest = ScheduleValidateRequest(),
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    """
    Run deterministic conflict validation & instructor load computation on either
    the submitted in-memory draft `blocks` or the persisted semester blocks without
    writing anything to MongoDB.
    """
    await _ensure_semester_exists(semester_id)
    db = db_manager.get_db()

    if payload.blocks is not None:
        target_blocks = _normalize_draft_blocks(semester_id, payload.blocks)
    else:
        raw_docs = await db["schedule_blocks"].find({"semester_id": semester_id}).to_list(length=None)
        target_blocks = [serialize_doc(b) for b in raw_docs]

    instructors, rooms, subjects = await _load_master_data()
    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}
    ins_by_id = {i["instructor_id"]: i for i in instructors}

    tag_extra_load_blocks(target_blocks, subjects_by_code, ins_by_id)
    conflicts = validate_schedule(target_blocks, instructors, rooms, subjects)
    instructor_loads = compute_instructor_loads(target_blocks, subjects_by_code, ins_by_id)
    target_blocks.sort(key=lambda b: (b["day_pattern"], b["start_slot"], b["room_code"]))

    return ScheduleValidateResponse(
        semester_id=semester_id,
        blocks=target_blocks,
        conflicts=conflicts,
        has_conflicts=any(c.severity in ("CRITICAL", "HIGH") for c in conflicts),
        instructor_loads=instructor_loads,
    )


@app.post("/api/schedules/{semester_id}/auto-resolve", response_model=GenerateScheduleResponse)
async def auto_resolve_conflicts(
    semester_id: str,
    payload: AutoResolveRequest = AutoResolveRequest(),
    _current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER")),
):
    """
    Run minimal-perturbation CP-SAT conflict auto-resolution in memory on either the
    submitted draft `blocks` or existing semester blocks WITHOUT persisting to MongoDB.
    The frontend receives the resolved blocks and `resolution_log` to review, Undo, or Save.
    """
    await _ensure_semester_exists(semester_id)
    db = db_manager.get_db()

    if payload.blocks is not None:
        existing_blocks = _normalize_draft_blocks(semester_id, payload.blocks)
    else:
        existing_blocks = await db["schedule_blocks"].find({"semester_id": semester_id}).to_list(length=None)

    if not existing_blocks:
        raise HTTPException(
            status_code=400,
            detail=f"No schedule blocks exist for semester '{semester_id}'. Generate a schedule first.",
        )

    instructors, rooms, subjects = await _load_master_data()

    max_time = (
        payload.max_time_seconds
        if payload.max_time_seconds is not None
        else SOLVER_MAX_TIME_SECONDS
    )

    try:
        result = await asyncio.to_thread(
            auto_resolve_schedule,
            semester_id,
            existing_blocks,
            instructors,
            rooms,
            subjects,
            max_time,
            SOLVER_NUM_WORKERS,
        )
    except SolverInfeasibleError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc))

    resolved_blocks = [serialize_doc(dict(b)) for b in result["blocks"]]
    resolved_blocks.sort(key=lambda b: (b["day_pattern"], b["start_slot"], b["room_code"]))

    return GenerateScheduleResponse(
        semester_id=semester_id,
        blocks=resolved_blocks,
        conflicts=result["conflicts"],
        metrics=result["metrics"],
        resolution_log=result["resolution_log"],
    )


_EXPORT_DAY_DISPLAY: dict[str, str] = {
    "MTH": "M/TH",
    "TF": "T/F",
    "W": "W",
    "S": "S",
}
_EXPORT_DAY_ORDER: dict[str, int] = {"MTH": 0, "TF": 1, "W": 2, "S": 3}
_SEMESTER_FULL_NAMES: dict[str, str] = {
    "1st Sem": "First Semester",
    "2nd Sem": "Second Semester",
    "Summer": "Summer",
}


def _format_semester_banner(sem_doc: dict[str, Any]) -> str:
    term_raw = str(sem_doc.get("semester") or "")
    term_full = _SEMESTER_FULL_NAMES.get(term_raw, term_raw or "Semester")
    ay = str(sem_doc.get("academic_year") or "")
    return f"{term_full} SY {ay}".strip()


def _format_day_display(day_pattern: str) -> str:
    return _EXPORT_DAY_DISPLAY.get(day_pattern.upper(), day_pattern.upper())


@app.get("/api/schedules/{semester_id}/export")
async def export_schedule(
    semester_id: str,
    view: Literal["class_list", "matrix"] = Query(default="class_list"),
    format: Optional[str] = Query(default=None, pattern=r"^(csv|xlsx)$"),
    day_pattern: str = Query(default="ALL"),
    instructor_id: Optional[str] = Query(default=None),
    current_user: dict[str, Any] = Depends(require_roles("ADMIN", "MAIN_SCHEDULER", "INSTRUCTOR")),
):
    sem_doc = await _ensure_semester_exists(semester_id)
    if current_user["role"] == "INSTRUCTOR" and sem_doc.get("status") != "Finalized":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Instructors can only export Finalized schedules.",
        )
    db = db_manager.get_db()

    block_query: dict[str, Any] = {"semester_id": semester_id}
    if instructor_id:
        block_query["instructor_id"] = instructor_id.strip()

    blocks = (
        await db["schedule_blocks"]
        .find(block_query)
        .sort([("day_pattern", 1), ("start_slot", 1), ("room_code", 1)])
        .to_list(length=None)
    )
    offerings = await db["section_offerings"].find({"semester_id": semester_id}).to_list(length=None)
    instructors, rooms, subjects = await _load_master_data()

    safe_sem = re.sub(r"[^A-Za-z0-9_-]", "_", semester_id)

    if view == "matrix":
        day_filter = (day_pattern or "ALL").strip().upper()
        if day_filter != "ALL" and day_filter not in VALID_DAY_PATTERNS:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid day_pattern '{day_pattern}'. Expected ALL, MTH, TF, W, or S.",
            )

        xlsx_bytes = build_schedule_matrix_xlsx(
            semester_doc=sem_doc,
            blocks=blocks,
            rooms=rooms,
            instructors=instructors,
            subjects=subjects,
            day_pattern=day_filter,
        )
        filename = f"Columban_CCS_Schedule_Matrix_{safe_sem}.xlsx"
        return StreamingResponse(
            io.BytesIO(xlsx_bytes),
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    # Default: Formatted Columban College Semestral Class List (.CSV with UTF-8 BOM)
    ins_by_id = {i["instructor_id"]: i for i in instructors}
    subj_by_code = {s["subject_code"].upper(): s for s in subjects}
    offerings_by_id = {o["offering_id"]: o for o in offerings}
    sem_banner = _format_semester_banner(sem_doc)

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["COLUMBAN COLLEGE"])
    writer.writerow(["No. 1, 1st St., New Asinan, Olongapo City 2200, Philippines"])
    writer.writerow([])
    writer.writerow(["Class List"])
    writer.writerow([sem_banner])
    writer.writerow([])
    writer.writerow(
        [
            "#",
            "Section",
            "Subject Code",
            "Description",
            "Subject Area",
            "Total Enrolled",
            "Schedule",
            "Professor",
        ]
    )

    expanded_rows: list[tuple[str, str, str, str, str, str, str]] = []
    for blk in blocks:
        day_disp = _format_day_display(blk["day_pattern"])
        start_compact = slot_to_compact_time_str(blk["start_slot"])
        end_compact = slot_to_compact_time_str(blk["end_slot"])
        schedule_str = f"{day_disp} | {start_compact}-{end_compact} | Room#{blk['room_code']}"
        professor = ins_by_id.get(blk["instructor_id"], {}).get("name", blk["instructor_id"])

        offering_ids = blk.get("offering_ids") or []
        matched_offerings = [offerings_by_id[oid] for oid in offering_ids if oid in offerings_by_id]

        if matched_offerings:
            for off in matched_offerings:
                sec = off.get("section_code") or f"{off['program']} {off['year_level']}-{off['section']}"
                code = str(off["subject_code"]).upper()
                subj_doc = subj_by_code.get(code, {})
                desc = subj_doc.get("subject_name") or code
                area = subj_doc.get("subject_area") or infer_subject_area(code, desc)
                enrolled = (
                    str(off["enrollee_size"])
                    if off.get("enrollee_size") is not None
                    else "_"
                )
                expanded_rows.append((sec, code, desc, area, enrolled, schedule_str, professor))
        else:
            # Fallback for ad-hoc manual blocks whose offering_ids are not persisted in section_offerings
            sec_codes = blk.get("section_codes") or [""]
            subj_codes = [str(c).upper() for c in (blk.get("subject_codes") or [""])]
            if len(sec_codes) == len(subj_codes):
                pairs = list(zip(sec_codes, subj_codes))
            else:
                pairs = [(sec, subj_codes[0]) for sec in sec_codes]
            for sec, code in pairs:
                subj_doc = subj_by_code.get(code, {})
                desc = subj_doc.get("subject_name") or code
                area = subj_doc.get("subject_area") or infer_subject_area(code, desc)
                enrolled = (
                    str(blk["combined_enrollee_size"])
                    if len(pairs) == 1 and blk.get("combined_enrollee_size") is not None
                    else "_"
                )
                expanded_rows.append((sec, code, desc, area, enrolled, schedule_str, professor))

    expanded_rows.sort(key=lambda r: (r[0].upper(), r[1].upper()))
    for idx_num, (sec, code, desc, area, enrolled, schedule_str, professor) in enumerate(
        expanded_rows, start=1
    ):
        writer.writerow(
            [
                idx_num,
                _safe_csv_cell(sec),
                _safe_csv_cell(code),
                _safe_csv_cell(desc),
                _safe_csv_cell(area),
                _safe_csv_cell(enrolled),
                _safe_csv_cell(schedule_str),
                _safe_csv_cell(professor),
            ]
        )

    filename = f"Columban_CCS_Class_List_{safe_sem}.csv"
    csv_with_bom = "\ufeff" + output.getvalue()
    return StreamingResponse(
        iter([csv_with_bom]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
