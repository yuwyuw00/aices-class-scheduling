"""
AI-CES v1 — Pydantic v2 Domain Models, Slot Utilities & API Schemas.

Time Discretization:
  07:00 AM -> slot 0
  07:30 AM -> slot 1
  ...
  08:30 PM -> slot 27
  09:00 PM -> slot 28 (exclusive upper bound)
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

# ---------------------------------------------------------------------------
# Enumerations & Constants
# ---------------------------------------------------------------------------

EmploymentType = Literal["Full-Time", "Part-Time"]
DayPattern = Literal["MTH", "TF", "W", "S"]
ProgramType = Literal["BSCS", "BSIT", "BOTH", "GED"]
SubjectArea = Literal[
    "College of Arts, Sciences, and Education",
    "College of Computer Studies",
    "Physical Education",
    "CMT/NSTP",
]
OfferingProgram = Literal["BSCS", "BSIT"]
RoomType = Literal["Lecture", "Laboratory", "Gymnasium", "Special"]
SemesterTerm = Literal["1st Sem", "2nd Sem", "Summer"]
SemesterStatus = Literal["Draft", "Active", "Finalized", "Archived"]
MergeReason = Literal["PATHFIT_SHARED", "LOW_ENROLLMENT_MERGE"]
BlockSource = Literal["AI_GENERATED", "LOCKED", "MANUAL_OVERRIDE", "AI_OPTIMIZED"]
ConflictSeverity = Literal["CRITICAL", "HIGH", "WARNING"]

SUBJECT_AREAS: tuple[SubjectArea, ...] = (
    "College of Arts, Sciences, and Education",
    "College of Computer Studies",
    "Physical Education",
    "CMT/NSTP",
)
VALID_DAY_PATTERNS: tuple[DayPattern, ...] = ("MTH", "TF", "W", "S")
PAIRED_DAYS: set[str] = {"MTH", "TF"}
SINGLE_DAYS: set[str] = {"W", "S"}

MIN_SLOT = 0    # 07:00 AM
MAX_SLOT = 28   # 09:00 PM (exclusive end bound)
LUNCH_START_SLOT = 10  # 12:00 PM
LUNCH_END_SLOT = 12    # 01:00 PM
BASE_MINUTES = 7 * 60  # 07:00 in minutes from midnight
SLOT_MINUTES = 30

# Valid duration (in 30-min slots) indexed by (is_paired_day, weekly_hours)
DURATION_SLOTS_MAP: dict[tuple[bool, int], int] = {
    (True, 3): 3,   # Paired day (MTH/TF), 3 hrs/wk -> 1.5 hrs/day (3 slots)
    (True, 5): 5,   # Paired day (MTH/TF), 5 hrs/wk -> 2.5 hrs/day (5 slots)
    (False, 3): 6,  # Single day (W/S),   3 hrs/wk -> 3.0 hrs straight (6 slots)
    (False, 2): 4,  # Single day (W/S),   2 hrs/wk -> 2.0 hrs straight (4 slots)
    (False, 5): 10, # Single day (W/S),   5 hrs/wk -> 5.0 hrs straight (10 slots)
}

_TIME_24_RE = re.compile(r"^([01]?\d|2[0-3]):([0-5]\d)$")
_TIME_12_RE = re.compile(r"^(0?\d|1[0-2]):([0-5]\d)\s*(AM|PM)$", re.IGNORECASE)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def overlaps_lunch(start_slot: int, end_slot: int) -> bool:
    """Return True if [start_slot, end_slot) overlaps the fixed 12:00 PM–01:00 PM lunch break (slots 10..12)."""
    return start_slot < LUNCH_END_SLOT and end_slot > LUNCH_START_SLOT


def slot_to_time_str(slot: int) -> str:
    """Convert half-hour slot index (0..28) to 'hh:mm AM/PM'."""
    if slot < MIN_SLOT or slot > MAX_SLOT:
        raise ValueError(f"Slot {slot} is outside valid range [{MIN_SLOT}, {MAX_SLOT}].")
    total_mins = BASE_MINUTES + slot * SLOT_MINUTES
    hour24, minute = divmod(total_mins, 60)
    meridiem = "AM" if hour24 < 12 else "PM"
    hour12 = hour24 % 12
    if hour12 == 0:
        hour12 = 12
    return f"{hour12:02d}:{minute:02d} {meridiem}"


def slot_to_compact_time_str(slot: int) -> str:
    """Convert half-hour slot index (0..28) to compact '7:00AM' / '1:30PM' format."""
    if slot < MIN_SLOT or slot > MAX_SLOT:
        raise ValueError(f"Slot {slot} is outside valid range [{MIN_SLOT}, {MAX_SLOT}].")
    total_mins = BASE_MINUTES + slot * SLOT_MINUTES
    hour24, minute = divmod(total_mins, 60)
    meridiem = "AM" if hour24 < 12 else "PM"
    hour12 = hour24 % 12
    if hour12 == 0:
        hour12 = 12
    return f"{hour12}:{minute:02d}{meridiem}"


def slot_to_24h_str(slot: int) -> str:
    """Convert half-hour slot index (0..28) to 'HH:MM' 24-hour string."""
    if slot < MIN_SLOT or slot > MAX_SLOT:
        raise ValueError(f"Slot {slot} is outside valid range [{MIN_SLOT}, {MAX_SLOT}].")
    total_mins = BASE_MINUTES + slot * SLOT_MINUTES
    hour24, minute = divmod(total_mins, 60)
    return f"{hour24:02d}:{minute:02d}"


def infer_subject_area(subject_code: str, description: str = "") -> SubjectArea:
    """
    Classify a subject into one of Columban College's 4 official Subject Areas
    based on subject code prefix and optional description.
    """
    code = (subject_code or "").strip().upper()
    desc = (description or "").strip().upper()

    if code.startswith("PAF") or "PATHFIT" in desc or "PHYSICAL EDUCATION" in desc:
        return "Physical Education"
    if code.startswith("NST") or "NSTP" in desc or "NATIONAL SERVICE TRAINING" in desc:
        return "CMT/NSTP"
    if code.startswith(("CSM", "CSP", "ICT")):
        return "College of Computer Studies"
    if code.startswith(("GED", "GEE", "REL", "FIL", "MTH", "PHY")):
        return "College of Arts, Sciences, and Education"
    if any(k in desc for k in ("PROGRAMMING", "COMPUTER", "NETWORK", "SOFTWARE", "DATABASE", "CAPSTONE")):
        return "College of Computer Studies"
    return "College of Arts, Sciences, and Education"


def time_str_to_slot(value: str) -> int:
    """
    Parse either '07:00'..'21:00' (24-hour) or '07:00 AM'..'09:00 PM' (12-hour)
    into a half-hour slot index in [0, 28].
    """
    raw = value.strip()
    m12 = _TIME_12_RE.match(raw)
    if m12:
        hour = int(m12.group(1))
        minute = int(m12.group(2))
        meridiem = m12.group(3).upper()
        if meridiem == "AM":
            hour24 = 0 if hour == 12 else hour
        else:
            hour24 = 12 if hour == 12 else hour + 12
    else:
        m24 = _TIME_24_RE.match(raw)
        if not m24:
            raise ValueError(f"Invalid time format '{value}'. Expected 'HH:MM' or 'hh:mm AM/PM'.")
        hour24 = int(m24.group(1))
        minute = int(m24.group(2))

    if minute not in (0, 30):
        raise ValueError(f"Time '{value}' must be aligned to 30-minute increments (:00 or :30).")

    total_mins = hour24 * 60 + minute
    slot = (total_mins - BASE_MINUTES) // SLOT_MINUTES
    if slot < MIN_SLOT or slot > MAX_SLOT:
        raise ValueError(
            f"Time '{value}' is outside operational hours (07:00 AM - 09:00 PM)."
        )
    return slot


def get_duration_slots(day_pattern: DayPattern, weekly_hours: int) -> Optional[int]:
    """Return required slot duration for (day_pattern, weekly_hours), or None if invalid."""
    is_paired = day_pattern in PAIRED_DAYS
    return DURATION_SLOTS_MAP.get((is_paired, weekly_hours))


def get_valid_days_for_weekly_hours(weekly_hours: int) -> list[DayPattern]:
    """Return valid day patterns for a subject's weekly hours."""
    if weekly_hours == 2:
        return ["W", "S"]
    if weekly_hours in (3, 5):
        return ["MTH", "TF", "W", "S"]
    raise ValueError(f"Unsupported weekly_hours={weekly_hours}. Must be 2, 3, or 5.")


# ---------------------------------------------------------------------------
# 1. Instructors
# ---------------------------------------------------------------------------


class TimeWindow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    day_pattern: DayPattern
    start_time: str = Field(..., description="Start time within 07:00-21:00 (24h or 12h AM/PM)")
    end_time: str = Field(..., description="End time within 07:00-21:00 (24h or 12h AM/PM)")

    @model_validator(mode="after")
    def validate_bounds(self) -> "TimeWindow":
        start_slot = time_str_to_slot(self.start_time)
        end_slot = time_str_to_slot(self.end_time)
        if end_slot <= start_slot:
            raise ValueError("TimeWindow end_time must be strictly after start_time.")
        self.start_time = slot_to_24h_str(start_slot)
        self.end_time = slot_to_24h_str(end_slot)
        return self

    def to_slots(self) -> tuple[int, int]:
        return time_str_to_slot(self.start_time), time_str_to_slot(self.end_time)


class InstructorBase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    instructor_id: str = Field(..., min_length=2, max_length=32, pattern=r"^[A-Za-z0-9_-]+$")
    name: str = Field(..., min_length=2, max_length=120)
    employment_type: EmploymentType
    max_regular_loads: int = Field(default=8, ge=1, le=12)
    allow_extra_load: bool = Field(default=True)
    subject_forte: list[str] = Field(default_factory=list)
    available_days: list[DayPattern] = Field(default_factory=lambda: ["MTH", "TF", "W"])
    preferred_time_windows: list[TimeWindow] = Field(default_factory=list)

    @field_validator("subject_forte")
    @classmethod
    def normalize_forte(cls, v: list[str]) -> list[str]:
        return list(dict.fromkeys(code.strip().upper() for code in v if code.strip()))

    @field_validator("available_days")
    @classmethod
    def dedupe_days(cls, v: list[DayPattern]) -> list[DayPattern]:
        if not v:
            raise ValueError("available_days must contain at least one day pattern.")
        return list(dict.fromkeys(v))

    @model_validator(mode="after")
    def enforce_employment_rules(self) -> "InstructorBase":
        if self.employment_type == "Part-Time":
            self.max_regular_loads = min(self.max_regular_loads, 5)
            self.allow_extra_load = False
        else:
            if self.max_regular_loads <= 0:
                self.max_regular_loads = 8

        # Keep available_days and preferred_time_windows strictly synchronized.
        # If explicit windows are provided, available_days is derived from them
        # in canonical day order; otherwise default 07:00-21:00 windows are created.
        if self.preferred_time_windows:
            window_days = {w.day_pattern for w in self.preferred_time_windows}
            self.available_days = [d for d in VALID_DAY_PATTERNS if d in window_days]
        else:
            self.preferred_time_windows = [
                TimeWindow(day_pattern=d, start_time="07:00", end_time="21:00")
                for d in self.available_days
            ]
        return self


class InstructorCreate(InstructorBase):
    pass


class InstructorUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    employment_type: Optional[EmploymentType] = None
    max_regular_loads: Optional[int] = Field(default=None, ge=1, le=12)
    allow_extra_load: Optional[bool] = None
    subject_forte: Optional[list[str]] = None
    available_days: Optional[list[DayPattern]] = None
    preferred_time_windows: Optional[list[TimeWindow]] = None


class InstructorResponse(InstructorBase):
    model_config = ConfigDict(extra="ignore")

    id: Optional[str] = None
    max_regular_units: int = 24
    current_loads: int = 0
    current_units: int = 0
    is_extra_load: bool = False


# ---------------------------------------------------------------------------
# 2. Subjects
# ---------------------------------------------------------------------------


class SubjectBase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    subject_code: str = Field(..., min_length=2, max_length=32, pattern=r"^[A-Za-z0-9_-]+$")
    subject_name: str = Field(..., min_length=2, max_length=160)
    subject_area: SubjectArea
    lec_units: int = Field(..., ge=0, le=6)
    lab_units: int = Field(..., ge=0, le=6)
    total_units: int = Field(..., ge=0, le=12)
    weekly_hours: Literal[2, 3, 5]
    requires_lab: bool = False
    is_pe_or_gym: bool = False
    mergeable_equivalents: list[str] = Field(default_factory=list)

    @field_validator("subject_code")
    @classmethod
    def upper_code(cls, v: str) -> str:
        return v.strip().upper()

    @field_validator("mergeable_equivalents")
    @classmethod
    def normalize_equivalents(cls, v: list[str]) -> list[str]:
        return list(dict.fromkeys(code.strip().upper() for code in v if code.strip()))

    @model_validator(mode="after")
    def validate_subject_consistency(self) -> "SubjectBase":
        if self.lab_units > 0 and not self.requires_lab:
            self.requires_lab = True
        if self.is_pe_or_gym and self.requires_lab:
            raise ValueError("A subject cannot simultaneously require a Laboratory and Gymnasium.")
        return self


class SubjectCreate(SubjectBase):
    pass


class SubjectUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    subject_name: Optional[str] = Field(default=None, min_length=2, max_length=160)
    subject_area: Optional[SubjectArea] = None
    lec_units: Optional[int] = Field(default=None, ge=0, le=6)
    lab_units: Optional[int] = Field(default=None, ge=0, le=6)
    total_units: Optional[int] = Field(default=None, ge=0, le=12)
    weekly_hours: Optional[Literal[2, 3, 5]] = None
    requires_lab: Optional[bool] = None
    is_pe_or_gym: Optional[bool] = None
    mergeable_equivalents: Optional[list[str]] = None


class SubjectResponse(SubjectBase):
    model_config = ConfigDict(extra="ignore")

    id: Optional[str] = None

    @model_validator(mode="before")
    @classmethod
    def backfill_legacy_subject_area(cls, data: object) -> object:
        if isinstance(data, dict):
            area = data.get("subject_area")
            if area not in SUBJECT_AREAS:
                out = dict(data)
                out["subject_area"] = infer_subject_area(
                    str(out.get("subject_code", "")),
                    str(out.get("subject_name", "")),
                )
                return out
        return data


# ---------------------------------------------------------------------------
# 3. Rooms
# ---------------------------------------------------------------------------


class RoomBase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    room_code: str = Field(..., min_length=2, max_length=32, pattern=r"^[A-Za-z0-9_-]+$")
    room_type: RoomType
    student_capacity: int = Field(..., ge=5, le=500)

    @field_validator("room_code")
    @classmethod
    def upper_room_code(cls, v: str) -> str:
        return v.strip().upper()


class RoomCreate(RoomBase):
    pass


class RoomUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    room_type: Optional[RoomType] = None
    student_capacity: Optional[int] = Field(default=None, ge=5, le=500)


class RoomResponse(RoomBase):
    model_config = ConfigDict(extra="ignore")

    id: Optional[str] = None


# ---------------------------------------------------------------------------
# 4. Semesters & Section Offerings
# ---------------------------------------------------------------------------


class SemesterCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    semester_id: str = Field(..., min_length=3, max_length=48, pattern=r"^[A-Za-z0-9_-]+$")
    academic_year: str = Field(..., min_length=4, max_length=20)
    semester: SemesterTerm
    status: SemesterStatus = "Draft"


class SemesterUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    academic_year: Optional[str] = Field(default=None, min_length=4, max_length=20)
    semester: Optional[SemesterTerm] = None
    status: Optional[SemesterStatus] = None


class SemesterResponse(SemesterCreate):
    model_config = ConfigDict(extra="ignore")

    id: Optional[str] = None
    conflict_count: Optional[int] = None
    block_count: Optional[int] = None
    offering_count: Optional[int] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class SectionOfferingBase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    offering_id: str = Field(..., min_length=2, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    semester_id: str = Field(..., min_length=3, max_length=48)
    subject_code: str = Field(..., min_length=2, max_length=32)
    program: OfferingProgram
    year_level: int = Field(..., ge=1, le=4)
    section: Literal["A", "B", "C", "D"]
    section_code: Optional[str] = None
    enrollee_size: Optional[int] = Field(default=None, ge=1, le=200)
    is_locked: bool = False
    merge_group_id: Optional[str] = None

    @field_validator("subject_code")
    @classmethod
    def upper_subj(cls, v: str) -> str:
        return v.strip().upper()

    @model_validator(mode="after")
    def populate_section_code(self) -> "SectionOfferingBase":
        if not self.section_code:
            self.section_code = f"{self.program} {self.year_level}-{self.section}"
        return self


class SectionOfferingCreate(SectionOfferingBase):
    pass


class SectionOfferingUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    subject_code: Optional[str] = None
    program: Optional[OfferingProgram] = None
    year_level: Optional[int] = Field(default=None, ge=1, le=4)
    section: Optional[Literal["A", "B", "C", "D"]] = None
    enrollee_size: Optional[int] = Field(default=None, ge=1, le=200)
    is_locked: Optional[bool] = None
    merge_group_id: Optional[str] = None


class SectionOfferingResponse(SectionOfferingBase):
    model_config = ConfigDict(extra="ignore")

    id: Optional[str] = None


# ---------------------------------------------------------------------------
# 5. Schedule Blocks & Conflict / Solver Payloads
# ---------------------------------------------------------------------------


class ScheduleBlockBase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    block_id: str = Field(..., min_length=2, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    semester_id: str = Field(..., min_length=3, max_length=48)
    offering_ids: list[str] = Field(..., min_length=1)
    subject_codes: list[str] = Field(..., min_length=1)
    section_codes: list[str] = Field(..., min_length=1)
    combined_enrollee_size: Optional[int] = Field(default=None, ge=1, le=500)
    instructor_id: str = Field(..., min_length=2, max_length=32)
    room_code: str = Field(..., min_length=2, max_length=32)
    day_pattern: DayPattern
    start_slot: int = Field(..., ge=MIN_SLOT, le=MAX_SLOT - 1)
    end_slot: int = Field(..., ge=MIN_SLOT + 1, le=MAX_SLOT)
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    is_locked: bool = False
    is_merged: bool = False
    merge_reason: Optional[MergeReason] = None
    source: BlockSource = "MANUAL_OVERRIDE"
    is_extra_load: bool = False

    @field_validator("subject_codes")
    @classmethod
    def upper_subjects(cls, v: list[str]) -> list[str]:
        return list(dict.fromkeys(s.strip().upper() for s in v if s.strip()))

    @field_validator("room_code")
    @classmethod
    def upper_room(cls, v: str) -> str:
        return v.strip().upper()

    @model_validator(mode="after")
    def validate_slots_and_times(self) -> "ScheduleBlockBase":
        if self.end_slot <= self.start_slot:
            raise ValueError("end_slot must be strictly greater than start_slot.")
        if self.end_slot > MAX_SLOT:
            raise ValueError("No class may end after slot 28 (09:00 PM).")
        self.start_time = slot_to_time_str(self.start_slot)
        self.end_time = slot_to_time_str(self.end_slot)
        if len(self.offering_ids) > 1 or len(self.section_codes) > 1:
            self.is_merged = True
        if self.is_locked and self.source == "AI_GENERATED":
            self.source = "LOCKED"
        return self


class ScheduleBlockCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    offering_ids: list[str] = Field(..., min_length=1)
    subject_codes: list[str] = Field(..., min_length=1)
    section_codes: list[str] = Field(..., min_length=1)
    combined_enrollee_size: Optional[int] = Field(default=None, ge=1, le=500)
    instructor_id: str = Field(..., min_length=2, max_length=32)
    room_code: str = Field(..., min_length=2, max_length=32)
    day_pattern: DayPattern
    start_slot: int = Field(..., ge=MIN_SLOT, le=MAX_SLOT - 1)
    end_slot: int = Field(..., ge=MIN_SLOT + 1, le=MAX_SLOT)
    is_locked: bool = False
    is_merged: bool = False
    merge_reason: Optional[MergeReason] = None
    source: BlockSource = "MANUAL_OVERRIDE"

    @model_validator(mode="after")
    def validate_slot_range(self) -> "ScheduleBlockCreate":
        if self.end_slot <= self.start_slot:
            raise ValueError("end_slot must be strictly greater than start_slot.")
        if self.end_slot > MAX_SLOT:
            raise ValueError("No class may end after slot 28 (09:00 PM).")
        return self


class ScheduleBlockPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    instructor_id: Optional[str] = None
    room_code: Optional[str] = None
    day_pattern: Optional[DayPattern] = None
    start_slot: Optional[int] = Field(default=None, ge=MIN_SLOT, le=MAX_SLOT - 1)
    end_slot: Optional[int] = Field(default=None, ge=MIN_SLOT + 1, le=MAX_SLOT)
    combined_enrollee_size: Optional[int] = Field(default=None, ge=1, le=500)
    is_locked: Optional[bool] = None
    source: Optional[BlockSource] = None

    @model_validator(mode="after")
    def validate_partial_slot_range(self) -> "ScheduleBlockPatch":
        if (
            self.start_slot is not None
            and self.end_slot is not None
            and self.end_slot <= self.start_slot
        ):
            raise ValueError("end_slot must be strictly greater than start_slot.")
        return self


class ScheduleBlockResponse(ScheduleBlockBase):
    model_config = ConfigDict(extra="ignore")

    id: Optional[str] = None


class ConflictItem(BaseModel):
    conflict_id: str
    type: str
    severity: ConflictSeverity
    affected_block_ids: list[str]
    message: str


class ScheduleMutationResponse(BaseModel):
    block: ScheduleBlockResponse
    conflicts: list[ConflictItem]
    has_conflicts: bool


class GenerateScheduleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enable_auto_merge: bool = True
    low_enrollment_threshold: int = Field(default=22, ge=5, le=35)
    max_time_seconds: Optional[float] = Field(default=None, ge=1.0, le=120.0)


class MergeBlocksRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    block_ids: list[str] = Field(default_factory=list)
    offering_ids: list[str] = Field(default_factory=list)
    merge_reason: MergeReason = "LOW_ENROLLMENT_MERGE"
    room_code: Optional[str] = None
    instructor_id: Optional[str] = None
    day_pattern: Optional[DayPattern] = None
    start_slot: Optional[int] = Field(default=None, ge=MIN_SLOT, le=MAX_SLOT - 1)
    end_slot: Optional[int] = Field(default=None, ge=MIN_SLOT + 1, le=MAX_SLOT)
    is_locked: bool = False


class AutoResolveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    max_time_seconds: Optional[float] = Field(default=None, ge=1.0, le=120.0)
    blocks: Optional[list[ScheduleBlockResponse | ScheduleBlockCreate]] = None


class ScheduleValidateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    blocks: Optional[list[ScheduleBlockResponse | ScheduleBlockCreate]] = None


class ScheduleValidateResponse(BaseModel):
    semester_id: str
    blocks: list[ScheduleBlockResponse]
    conflicts: list[ConflictItem]
    has_conflicts: bool
    instructor_loads: dict[str, dict[str, int | bool]]


class ScheduleSaveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    blocks: list[ScheduleBlockResponse | ScheduleBlockCreate]


class ScheduleSaveResponse(BaseModel):
    semester_id: str
    saved_count: int
    conflicts: list[ConflictItem]
    blocks: list[ScheduleBlockResponse]
    instructor_loads: dict[str, dict[str, int | bool]]


class SolverMetrics(BaseModel):
    status: str
    solve_time_ms: float
    total_blocks: int
    locked_blocks: int
    merged_blocks: int
    extra_load_blocks: int
    blocks_moved: int = 0
    conflicts_remaining: int = 0


class GenerateScheduleResponse(BaseModel):
    semester_id: str
    blocks: list[ScheduleBlockResponse]
    conflicts: list[ConflictItem]
    metrics: SolverMetrics
    resolution_log: list[str] = Field(default_factory=list)


class ScheduleListResponse(BaseModel):
    semester_id: str
    blocks: list[ScheduleBlockResponse]
    conflicts: list[ConflictItem]
    instructor_loads: dict[str, dict[str, int | bool]]


# ---------------------------------------------------------------------------
# 6. Schedule Trash (7-Day Soft-Delete & Restore)
# ---------------------------------------------------------------------------


class TrashMoveResponse(BaseModel):
    trash_id: str
    semester_id: str
    expires_at: datetime
    message: str


class TrashedScheduleSummary(BaseModel):
    model_config = ConfigDict(extra="ignore")

    trash_id: str
    semester_id: str
    academic_year: str
    semester: SemesterTerm
    status: SemesterStatus
    deleted_at: datetime
    expires_at: datetime
    days_remaining: int
    block_count: int
    offering_count: int


class TrashRestoreResponse(BaseModel):
    semester: SemesterResponse
    restored_from_semester_id: str
    block_count: int
    offering_count: int
    conflict_count: int
    message: str


# ---------------------------------------------------------------------------
# 7. Authentication & Role-Based Access Control (RBAC)
# ---------------------------------------------------------------------------

UserRole = Literal["ADMIN", "MAIN_SCHEDULER", "INSTRUCTOR"]
VALID_USER_ROLES: tuple[str, ...] = ("ADMIN", "MAIN_SCHEDULER", "INSTRUCTOR")

_USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{2,47}$")
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(..., min_length=2, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("username")
    @classmethod
    def normalize_username(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not cleaned:
            raise ValueError("Username is required.")
        return cleaned


class UserCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(..., min_length=3, max_length=48)
    full_name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=120)
    password: str = Field(..., min_length=6, max_length=128)
    role: UserRole = "INSTRUCTOR"
    linked_instructor_id: Optional[str] = Field(default=None, max_length=32)
    is_active: bool = True

    @field_validator("username")
    @classmethod
    def validate_username(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not _USERNAME_RE.match(cleaned):
            raise ValueError(
                "Username must be 3-48 characters using lowercase letters, numbers, '.', '_', or '-'."
            )
        return cleaned

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, v: str) -> str:
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return cleaned

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not _EMAIL_RE.match(cleaned):
            raise ValueError("Please provide a valid email address.")
        return cleaned

    @field_validator("linked_instructor_id")
    @classmethod
    def normalize_linked_instructor(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip().upper()
        return cleaned or None

    @model_validator(mode="after")
    def enforce_role_link(self) -> "UserCreate":
        if self.role != "INSTRUCTOR":
            self.linked_instructor_id = None
        return self


class UserUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    email: Optional[str] = Field(default=None, min_length=5, max_length=120)
    password: Optional[str] = Field(default=None, min_length=6, max_length=128)
    role: Optional[UserRole] = None
    linked_instructor_id: Optional[str] = Field(default=None, max_length=32)
    is_active: Optional[bool] = None

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if len(cleaned) < 2:
            raise ValueError("Full name must be at least 2 characters.")
        return cleaned

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip().lower()
        if not _EMAIL_RE.match(cleaned):
            raise ValueError("Please provide a valid email address.")
        return cleaned

    @field_validator("linked_instructor_id")
    @classmethod
    def normalize_linked_instructor(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip().upper()
        return cleaned or None


class UserResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: Optional[str] = None
    user_id: str
    username: str
    full_name: str
    email: str
    role: UserRole
    linked_instructor_id: Optional[str] = None
    is_active: bool = True
    created_at: datetime
    updated_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in_minutes: int
    user: UserResponse


