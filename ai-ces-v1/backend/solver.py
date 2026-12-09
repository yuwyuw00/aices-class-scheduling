"""
AI-CES v1 — Google OR-Tools CP-SAT Timetabling & Minimal-Perturbation Auto-Resolver.

Discretization:
  07:00 AM -> slot 0 ... 09:00 PM -> slot 28 (28 half-hour slots).
  Fixed Lunch Break: 12:00 PM -> slot 10 ... 01:00 PM -> slot 12 (excluded as hard rule).

Performance & Reliability Architecture:
  1. Pre-Solve Feasibility Diagnostics (`_run_presolve_diagnostics`):
     - Detects locked-block CRITICAL conflicts, Part-Time locked-load cap violations,
       total required loads exceeding total faculty ceiling capacity, and any unit with
       zero compatible rooms or zero available instructors before building CP-SAT.
  2. Fast Constructive Warm-Start (`_build_greedy_warm_start`):
     - Deterministically constructs a zero-hard-conflict assignment (with 1-step eviction
       swaps and up to 15 fast restarts under 150 ms) respecting lunch break, instructor
       raw availability windows, load/unit caps, room compatibility, and no-overlap rules.
     - Seeds CP-SAT via `model.AddHint(...)` across `is_day`, `start_var`, `assign_room`,
       `assign_ins`, and derived `active_rd` / `active_id` / `win_bools` variables.
     - Acts as a verified safety net if CP-SAT still terminates with `UNKNOWN`: when 100%
       of unlocked units are placed with 0 CRITICAL/HIGH conflicts confirmed by
       `validate_schedule()`, returns the verified schedule with `status="FEASIBLE"`.
  3. Zero-Redundancy Availability Windows & Standard Period Grid:
     - Raw availability windows are never split around lunch because `start_var[d]` already
       excludes every lunch-overlapping placement.
     - Pass 1 restricts `valid_starts` to clean standard period boundaries (always preserving
       any `warm_start` slot), `restrict_to_forte=True`, and `restrict_lecture_to_non_lab=True`.
     - Pass 2 automatically relaxes to all 30-minute offsets, all available instructors, and
       all compatible rooms; Pass 3 runs feasibility-only (`optimize_objective=False`) if
       Pass 2 terminates with `UNKNOWN`.
  4. Fast Two-Stage `auto_resolve_schedule`:
     - Stage 1 (5s budget): freezes non-conflicting unlocked blocks alongside locked blocks
       and solves only conflicting blocks (with greedy warm-start hints + 3-pass fallback).
     - Stage 2 (remaining budget): unfreezes unlocked blocks, hints clean blocks to stay in
       place via `model.AddHint(...)`, and solves with the 3-pass fallback.
"""

from __future__ import annotations

import os
import random
import threading
import time
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any, Optional

from ortools.sat.python import cp_model

from .models import (
    DayPattern,
    LUNCH_END_SLOT,
    LUNCH_START_SLOT,
    MAX_SLOT,
    MIN_SLOT,
    MergeReason,
    get_duration_slots,
    get_valid_days_for_weekly_hours,
    overlaps_lunch,
    slot_to_time_str,
    time_str_to_slot,
)
from .validator import tag_extra_load_blocks, validate_schedule

SOLVER_MAX_TIME_SECONDS: float = float(os.getenv("SOLVER_MAX_TIME_SECONDS", "30.0"))
SOLVER_NUM_WORKERS: int = int(os.getenv("SOLVER_NUM_WORKERS", str(min(8, os.cpu_count() or 4))))
DEFAULT_NUM_WORKERS: int = SOLVER_NUM_WORKERS

PASS1_MAX_TIME_SECONDS: float = 8.0
PASS2_MAX_TIME_SECONDS: float = 14.0
PASS3_MAX_TIME_SECONDS: float = 8.0
STAGE1_MAX_TIME_SECONDS: float = 5.0
SOLVER_RELATIVE_GAP_LIMIT: float = 0.05

# Clean standard period boundaries (never overlapping 12:00 PM–01:00 PM, slots 10..12)
STANDARD_PERIOD_STARTS: dict[int, tuple[int, ...]] = {
    3: (0, 3, 6, 12, 15, 18, 21, 24),  # 1.5h: 7:00, 8:30, 10:00, 1:00, 2:30, 4:00, 5:30, 7:00
    4: (0, 4, 6, 12, 16, 20, 24),      # 2.0h: 7:00, 9:00, 10:00, 1:00, 3:00, 5:00, 7:00
    5: (0, 5, 12, 17, 22),             # 2.5h: 7:00, 9:30, 1:00, 3:30, 6:00
    6: (0, 4, 12, 18, 22),             # 3.0h: 7:00, 9:00, 1:00, 4:00, 6:00
    10: (0, 12, 18),                   # 5.0h: 7:00, 1:00, 4:00
}

# unit_id -> (day_pattern, start_slot, room_code, instructor_id)
WarmStartAssignment = dict[str, tuple[DayPattern, int, str, str]]


@dataclass
class SchedulingUnit:
    """Single atomic scheduling block (either 1 offering or a merged group of offerings)."""

    unit_id: str
    block_id: str
    offering_ids: list[str]
    subject_codes: list[str]
    section_codes: list[str]
    combined_enrollee_size: Optional[int]
    weekly_hours: int
    unit_credits: int
    requires_lab: bool
    is_pe_or_gym: bool
    is_merged: bool = False
    merge_reason: Optional[MergeReason] = None
    # Previous assignment (used in auto-resolve minimal-perturbation mode)
    prev_day: Optional[DayPattern] = None
    prev_start_slot: Optional[int] = None
    prev_room_code: Optional[str] = None
    prev_instructor_id: Optional[str] = None
    prev_source: str = "AI_GENERATED"
    extra_meta: dict[str, Any] = field(default_factory=dict)


class SolverInfeasibleError(RuntimeError):
    """Raised when no feasible schedule satisfies all hard constraints."""


class _NoSolutionError(RuntimeError):
    """Internal signal when a single CP-SAT pass returns INFEASIBLE or UNKNOWN."""

    def __init__(
        self,
        status_name: str,
        elapsed_ms: float,
        message: str,
        pruned_any_unit: bool = True,
    ) -> None:
        super().__init__(message)
        self.status_name = status_name
        self.elapsed_ms = elapsed_ms
        self.pruned_any_unit = pruned_any_unit


class _FeasiblePlateauCallback(cp_model.CpSolverSolutionCallback):
    """
    Stops CP-SAT cleanly after at least one feasible solution is found and no
    further objective improvement occurs for `plateau_seconds`.

    The timer never starts before the first feasible solution, so CP-SAT uses
    its full time budget while searching for initial feasibility.
    """

    def __init__(self, plateau_seconds: float = 1.5) -> None:
        super().__init__()
        self.plateau_seconds = plateau_seconds
        self.solution_count = 0
        self.best_objective: Optional[float] = None
        self._lock = threading.Lock()
        self._timer: Optional[threading.Timer] = None
        self._closed = False

    def on_solution_callback(self) -> None:
        with self._lock:
            if self._closed:
                return
            self.solution_count += 1
            self.best_objective = float(self.ObjectiveValue())
            if self._timer is not None:
                self._timer.cancel()
            if self.plateau_seconds > 0:
                timer = threading.Timer(self.plateau_seconds, self._trigger_stop)
                timer.daemon = True
                self._timer = timer
                timer.start()

    def _trigger_stop(self) -> None:
        with self._lock:
            if self._closed:
                return
        self.StopSearch()

    def close(self) -> None:
        with self._lock:
            self._closed = True
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None


def _all_valid_starts_for_duration(duration_slots: int) -> list[int]:
    """Return every 30-minute start slot in [MIN_SLOT, MAX_SLOT - dur] not overlapping lunch."""
    return [
        s
        for s in range(MIN_SLOT, MAX_SLOT - duration_slots + 1)
        if not overlaps_lunch(s, s + duration_slots)
    ]


def _standard_starts_for_duration(duration_slots: int) -> list[int]:
    """
    Return clean standard period boundaries for `duration_slots` (filtering out any
    out-of-bounds or lunch-overlapping starts). Falls back to all valid 30-min starts
    for uncommon durations.
    """
    preset = STANDARD_PERIOD_STARTS.get(duration_slots)
    if preset is None:
        return _all_valid_starts_for_duration(duration_slots)
    return [
        s
        for s in preset
        if MIN_SLOT <= s and s + duration_slots <= MAX_SLOT and not overlaps_lunch(s, s + duration_slots)
    ]


def _room_compatible(
    room: dict[str, Any],
    unit: SchedulingUnit,
    restrict_lecture_to_non_lab: bool = False,
) -> bool:
    if (
        unit.combined_enrollee_size is not None
        and int(room["student_capacity"]) < unit.combined_enrollee_size
    ):
        return False
    r_type = room["room_type"]
    if unit.is_pe_or_gym:
        return r_type == "Gymnasium"
    if r_type == "Gymnasium":
        return False
    if unit.requires_lab:
        return r_type == "Laboratory"
    if restrict_lecture_to_non_lab:
        return r_type in ("Lecture", "Special")
    # Non-lab lectures may use Lecture, Special, or Laboratory (soft penalty prefers Lecture)
    return r_type in ("Lecture", "Special", "Laboratory")


def _window_has_valid_slot(ws: int, we: int, duration_slots: int) -> bool:
    """
    Check in O(1) whether at least one non-lunch interval `[s, s + duration_slots]`
    fits within `[ws, we]` clamped to `[MIN_SLOT, MAX_SLOT]`.
    """
    lo = max(MIN_SLOT, ws)
    hi = min(MAX_SLOT, we)
    if hi - lo < duration_slots:
        return False
    morning_end = min(hi, LUNCH_START_SLOT)
    if morning_end - lo >= duration_slots:
        return True
    afternoon_start = max(lo, LUNCH_END_SLOT)
    if hi - afternoon_start >= duration_slots:
        return True
    return False


def _instructor_windows_for_day(
    instructor: dict[str, Any], day_pattern: DayPattern, duration_slots: int
) -> Optional[list[tuple[int, int]]]:
    """
    Return the instructor's raw unsplit availability windows `[(ws, we), ...]` on `day_pattern`
    that can fit at least one non-lunch `[s, s + duration_slots]` placement.

    Return conventions:
      - `None`: Instructor is available all day (`MIN_SLOT..MAX_SLOT`) on `day_pattern`
        (either no `preferred_time_windows` configured, or a single full-day window),
        so CP-SAT needs ZERO window bound constraints.
      - `[]`: Instructor is unavailable on `day_pattern` or no raw window can fit a
        non-lunch placement of length `duration_slots`.
      - `[(ws, we), ...]`: One or more raw unsplit custom windows. Never split around lunch
        because `start_var[d]` already excludes every lunch-overlapping start slot.
    """
    all_windows = instructor.get("preferred_time_windows") or []
    if not all_windows:
        if day_pattern not in (instructor.get("available_days") or []):
            return []
        return None if _window_has_valid_slot(MIN_SLOT, MAX_SLOT, duration_slots) else []

    raw_windows = [w for w in all_windows if w.get("day_pattern") == day_pattern]
    if not raw_windows:
        return []

    valid_raw: list[tuple[int, int]] = []
    for w in raw_windows:
        ws = max(MIN_SLOT, time_str_to_slot(w["start_time"]))
        we = min(MAX_SLOT, time_str_to_slot(w["end_time"]))
        if _window_has_valid_slot(ws, we, duration_slots):
            valid_raw.append((ws, we))

    if not valid_raw:
        return []

    # Merge any overlapping or contiguous raw windows to avoid unnecessary disjunctions
    if len(valid_raw) > 1:
        valid_raw.sort()
        merged: list[tuple[int, int]] = [valid_raw[0]]
        for ws, we in valid_raw[1:]:
            prev_ws, prev_we = merged[-1]
            if ws <= prev_we:
                merged[-1] = (prev_ws, max(prev_we, we))
            else:
                merged.append((ws, we))
        valid_raw = merged

    if len(valid_raw) == 1 and valid_raw[0] == (MIN_SLOT, MAX_SLOT):
        return None

    return valid_raw


def _instructor_has_valid_slot_for_day(
    instructor: dict[str, Any], day_pattern: DayPattern, duration_slots: int
) -> bool:
    """Return True if at least one non-lunch `[s, s + duration_slots]` fits the instructor's availability."""
    windows = _instructor_windows_for_day(instructor, day_pattern, duration_slots)
    return windows is None or len(windows) > 0


def _slot_fits_windows(
    windows: Optional[list[tuple[int, int]]], start_slot: int, end_slot: int
) -> bool:
    """Check whether `[start_slot, end_slot]` fits inside instructor's raw windows."""
    if windows is None:
        return MIN_SLOT <= start_slot and end_slot <= MAX_SLOT
    if not windows:
        return False
    return any(ws <= start_slot and end_slot <= we for ws, we in windows)


def _intervals_overlap(s1: int, e1: int, s2: int, e2: int) -> bool:
    return s1 < e2 and s2 < e1


def _run_presolve_diagnostics(
    locked_blocks: list[dict[str, Any]],
    unlocked_units: list[SchedulingUnit],
    instructors: list[dict[str, Any]],
    rooms: list[dict[str, Any]],
    subjects: list[dict[str, Any]],
) -> None:
    """
    Pre-solve feasibility checks that catch obvious mathematical impossibilities
    before building the CP-SAT model and raise actionable `SolverInfeasibleError` messages.
    """
    # 1. Locked blocks must not conflict with each other
    if locked_blocks:
        locked_conflicts = [
            c
            for c in validate_schedule(locked_blocks, instructors, rooms, subjects)
            if c.severity == "CRITICAL"
        ]
        if locked_conflicts:
            raise SolverInfeasibleError(
                "Locked blocks conflict with each other: "
                + "; ".join(c.message for c in locked_conflicts)
            )

    if not unlocked_units:
        return

    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}

    # 2. Check total required loads vs. sum of all instructors' max load ceilings
    locked_loads_by_ins: dict[str, int] = defaultdict(int)
    locked_units_by_ins: dict[str, int] = defaultdict(int)
    for blk in locked_blocks:
        ins_id = blk["instructor_id"]
        locked_loads_by_ins[ins_id] += 1
        subj_codes = blk.get("subject_codes") or []
        u_credits = max(
            (int(subjects_by_code[c]["total_units"]) for c in subj_codes if c in subjects_by_code),
            default=3,
        )
        locked_units_by_ins[ins_id] += u_credits

    total_faculty_ceiling = 0
    for ins in instructors:
        ins_id = ins["instructor_id"]
        max_reg = int(ins.get("max_regular_loads", 8))
        max_reg_units = max_reg * 3
        emp_type = ins.get("employment_type", "Full-Time")
        allow_extra = bool(ins.get("allow_extra_load", False))
        base_loads = locked_loads_by_ins.get(ins_id, 0)
        base_units = locked_units_by_ins.get(ins_id, 0)

        if emp_type == "Part-Time" or not allow_extra:
            if base_loads > max_reg or base_units > max_reg_units:
                raise SolverInfeasibleError(
                    f"Locked blocks already assign {base_loads} loads / {base_units} units to "
                    f"{ins.get('name', ins_id)} ({emp_type}), exceeding their hard cap of "
                    f"{max_reg} loads / {max_reg_units} units."
                )
            total_faculty_ceiling += max_reg
        else:
            total_faculty_ceiling += max(max_reg + 4, base_loads)

    total_required_loads = len(locked_blocks) + len(unlocked_units)
    if total_required_loads > total_faculty_ceiling:
        raise SolverInfeasibleError(
            f"Insufficient faculty load capacity: {total_required_loads} total class blocks "
            f"({len(locked_blocks)} locked + {len(unlocked_units)} unlocked) exceed the combined "
            f"maximum faculty capacity of {total_faculty_ceiling} loads across {len(instructors)} "
            f"instructors. Add instructors, enable auto-merge, or reduce offerings."
        )

    # 3. Verify every unlocked unit has at least 1 compatible room and 1 available instructor
    for unit in unlocked_units:
        if not any(_room_compatible(r, unit, restrict_lecture_to_non_lab=False) for r in rooms):
            cap_note = (
                f" with capacity >= {unit.combined_enrollee_size}"
                if unit.combined_enrollee_size is not None
                else ""
            )
            room_kind = (
                "Gymnasium"
                if unit.is_pe_or_gym
                else ("Laboratory" if unit.requires_lab else "Lecture/Special/Laboratory")
            )
            raise SolverInfeasibleError(
                f"No compatible {room_kind} room{cap_note} available for "
                f"{'/'.join(unit.subject_codes)} ({', '.join(unit.section_codes)})."
            )

        base_days = get_valid_days_for_weekly_hours(unit.weekly_hours)
        has_any_ins = False
        for ins in instructors:
            for d in base_days:
                dur = get_duration_slots(d, unit.weekly_hours)
                if dur is not None and _instructor_has_valid_slot_for_day(ins, d, dur):
                    has_any_ins = True
                    break
            if has_any_ins:
                break
        if not has_any_ins:
            raise SolverInfeasibleError(
                f"No available instructor has a valid non-lunch time window for "
                f"{'/'.join(unit.subject_codes)} ({', '.join(unit.section_codes)}, "
                f"{unit.weekly_hours} hrs/wk)."
            )


def _build_greedy_warm_start(
    locked_blocks: list[dict[str, Any]],
    unlocked_units: list[SchedulingUnit],
    instructors: list[dict[str, Any]],
    rooms: list[dict[str, Any]],
    subjects_by_code: dict[str, dict[str, Any]],
    max_attempts: int = 15,
    time_budget_seconds: float = 0.15,
) -> tuple[WarmStartAssignment, bool]:
    """
    Fast deterministic constructive greedy/swap scheduler that builds a complete
    zero-hard-conflict warm-start assignment `unit_id -> (day, start_slot, room_code, instructor_id)`
    in < 150 ms.

    Strictly enforces:
      - 07:00 AM–09:00 PM hours & fixed 12:00 PM–01:00 PM lunch break
      - Instructor raw availability windows (`preferred_time_windows` or `available_days`)
      - Part-Time hard cap (<= max_regular_loads & <= max_regular_loads * 3 units)
      - Full-Time ceiling (<= max_regular_loads + 4 loads)
      - Room type & capacity compatibility
      - Zero overlap for rooms, instructors, and every section in single/merged blocks
    """
    if not unlocked_units:
        return {}, True

    t0 = time.perf_counter()
    instructors_by_id = {i["instructor_id"]: i for i in instructors}
    units_by_id = {u.unit_id: u for u in unlocked_units}

    # 1. Base occupancy & load/unit counts from locked blocks
    base_room_occ: dict[tuple[str, str], list[tuple[int, int, Optional[str]]]] = defaultdict(list)
    base_ins_occ: dict[tuple[str, str], list[tuple[int, int, Optional[str]]]] = defaultdict(list)
    base_sec_occ: dict[tuple[str, str], list[tuple[int, int, Optional[str]]]] = defaultdict(list)
    base_ins_loads: dict[str, int] = defaultdict(int)
    base_ins_units: dict[str, int] = defaultdict(int)

    for blk in locked_blocks:
        day = blk["day_pattern"]
        start = int(blk["start_slot"])
        end = int(blk["end_slot"])
        room_code = blk["room_code"].upper()
        ins_id = blk["instructor_id"]
        # None owner indicates immutable locked block
        base_room_occ[(room_code, day)].append((start, end, None))
        base_ins_occ[(ins_id, day)].append((start, end, None))
        for sec in blk.get("section_codes") or []:
            base_sec_occ[(sec, day)].append((start, end, None))
        base_ins_loads[ins_id] += 1
        subj_codes = blk.get("subject_codes") or []
        u_credits = max(
            (int(subjects_by_code[c]["total_units"]) for c in subj_codes if c in subjects_by_code),
            default=3,
        )
        base_ins_units[ins_id] += u_credits

    # Precompute instructor caps
    ins_meta: dict[str, tuple[int, int, bool, int]] = {}
    for ins in instructors:
        ins_id = ins["instructor_id"]
        max_reg = int(ins.get("max_regular_loads", 8))
        max_reg_units = max_reg * 3
        emp_type = ins.get("employment_type", "Full-Time")
        allow_extra = bool(ins.get("allow_extra_load", False)) and emp_type != "Part-Time"
        ceiling = max(max_reg + 4, base_ins_loads.get(ins_id, 0)) if allow_extra else max_reg
        ins_meta[ins_id] = (max_reg, max_reg_units, allow_extra, ceiling)

    # Precompute per-(ins_id, day, dur) raw windows & ordered start slots
    win_cache: dict[tuple[str, DayPattern, int], Optional[list[tuple[int, int]]]] = {}

    def get_windows(ins_obj: dict[str, Any], d: DayPattern, dur: int) -> Optional[list[tuple[int, int]]]:
        key = (ins_obj["instructor_id"], d, dur)
        if key not in win_cache:
            win_cache[key] = _instructor_windows_for_day(ins_obj, d, dur)
        return win_cache[key]

    ordered_starts_cache: dict[int, list[int]] = {}

    def get_ordered_starts(dur: int) -> list[int]:
        if dur not in ordered_starts_cache:
            std = _standard_starts_for_duration(dur)
            std_set = set(std)
            all_s = _all_valid_starts_for_duration(dur)
            extra = [s for s in all_s if s not in std_set]
            # Order: daytime standard -> daytime 30-min -> evening standard -> evening 30-min
            day_std = [s for s in std if s + dur <= 22]
            eve_std = [s for s in std if s + dur > 22]
            day_ext = [s for s in extra if s + dur <= 22]
            eve_ext = [s for s in extra if s + dur > 22]
            ordered_starts_cache[dur] = day_std + day_ext + eve_std + eve_ext
        return ordered_starts_cache[dur]

    # Precompute per-unit compatible rooms (non-lab first for lectures), forte set, and valid days
    unit_non_lab_rooms: dict[str, list[str]] = {}
    unit_all_rooms: dict[str, list[str]] = {}
    unit_forte_set: dict[str, set[str]] = {}
    unit_base_days: dict[str, list[DayPattern]] = {}
    unit_avail_ins: dict[str, list[str]] = {}
    unit_forte_count: dict[str, int] = {}

    for unit in unlocked_units:
        compat_rooms = [r for r in rooms if _room_compatible(r, unit, restrict_lecture_to_non_lab=False)]
        compat_rooms.sort(
            key=lambda r: (
                1 if (not unit.requires_lab and not unit.is_pe_or_gym and r["room_type"] == "Laboratory") else 0,
                int(r["student_capacity"]),
                r["room_code"].upper(),
            )
        )
        all_rcodes = [r["room_code"].upper() for r in compat_rooms]
        non_lab_rcodes = [
            r["room_code"].upper()
            for r in compat_rooms
            if _room_compatible(r, unit, restrict_lecture_to_non_lab=True)
        ]
        unit_all_rooms[unit.unit_id] = all_rcodes
        unit_non_lab_rooms[unit.unit_id] = non_lab_rcodes or all_rcodes

        subjs_set = {c.upper() for c in unit.subject_codes}
        f_set = {
            ins["instructor_id"]
            for ins in instructors
            if subjs_set.intersection(c.upper() for c in (ins.get("subject_forte") or []))
        }
        unit_forte_set[unit.unit_id] = f_set

        b_days = get_valid_days_for_weekly_hours(unit.weekly_hours)
        unit_base_days[unit.unit_id] = b_days

        avail_ids: list[str] = []
        f_cnt = 0
        for ins in instructors:
            ins_id = ins["instructor_id"]
            if any(
                (dur := get_duration_slots(d, unit.weekly_hours)) is not None
                and ((w := get_windows(ins, d, dur)) is None or len(w) > 0)
                for d in b_days
            ):
                avail_ids.append(ins_id)
                if ins_id in f_set:
                    f_cnt += 1
        unit_avail_ins[unit.unit_id] = avail_ids
        unit_forte_count[unit.unit_id] = f_cnt

    # Deterministic base sort: most-constrained first
    base_order = sorted(
        unlocked_units,
        key=lambda u: (
            0 if u.is_pe_or_gym else 1,
            0 if u.requires_lab else 1,
            -u.weekly_hours,
            unit_forte_count[u.unit_id],
            -(u.combined_enrollee_size or 0),
            u.unit_id,
        ),
    )

    best_assignment: WarmStartAssignment = {}
    stuck_unit_ids: list[str] = []

    for attempt in range(max_attempts):
        if attempt > 0 and (time.perf_counter() - t0) >= time_budget_seconds:
            break

        rng = random.Random(101 + attempt * 37)

        # Clone base occupancy & load tables
        room_occ: dict[tuple[str, str], list[tuple[int, int, Optional[str]]]] = defaultdict(
            list, {k: list(v) for k, v in base_room_occ.items()}
        )
        ins_occ: dict[tuple[str, str], list[tuple[int, int, Optional[str]]]] = defaultdict(
            list, {k: list(v) for k, v in base_ins_occ.items()}
        )
        sec_occ: dict[tuple[str, str], list[tuple[int, int, Optional[str]]]] = defaultdict(
            list, {k: list(v) for k, v in base_sec_occ.items()}
        )
        ins_loads: dict[str, int] = defaultdict(int, base_ins_loads)
        ins_units: dict[str, int] = defaultdict(int, base_ins_units)
        placed: WarmStartAssignment = {}

        def can_take_load(ins_id: str, credits: int) -> bool:
            max_reg, max_reg_units, allow_extra, ceiling = ins_meta[ins_id]
            cur_l = ins_loads[ins_id]
            cur_u = ins_units[ins_id]
            if not allow_extra:
                return (cur_l + 1 <= max_reg) and (cur_u + credits <= max_reg_units)
            return cur_l + 1 <= ceiling

        def place_unit(u: SchedulingUnit, day: DayPattern, start: int, room_code: str, ins_id: str) -> None:
            dur = get_duration_slots(day, u.weekly_hours)
            assert dur is not None
            end = start + dur
            room_occ[(room_code, day)].append((start, end, u.unit_id))
            ins_occ[(ins_id, day)].append((start, end, u.unit_id))
            for sec in u.section_codes:
                sec_occ[(sec, day)].append((start, end, u.unit_id))
            ins_loads[ins_id] += 1
            ins_units[ins_id] += u.unit_credits
            placed[u.unit_id] = (day, start, room_code, ins_id)

        def remove_unit(u_id: str) -> tuple[DayPattern, int, str, str]:
            u = units_by_id[u_id]
            day, start, room_code, ins_id = placed.pop(u_id)
            room_occ[(room_code, day)] = [x for x in room_occ[(room_code, day)] if x[2] != u_id]
            ins_occ[(ins_id, day)] = [x for x in ins_occ[(ins_id, day)] if x[2] != u_id]
            for sec in u.section_codes:
                sec_occ[(sec, day)] = [x for x in sec_occ[(sec, day)] if x[2] != u_id]
            ins_loads[ins_id] -= 1
            ins_units[ins_id] -= u.unit_credits
            return (day, start, room_code, ins_id)

        def find_direct_placement(
            u: SchedulingUnit, jitter: bool
        ) -> Optional[tuple[DayPattern, int, str, str]]:
            f_set = unit_forte_set[u.unit_id]
            cand_ins = [i for i in unit_avail_ins[u.unit_id] if can_take_load(i, u.unit_credits)]
            if not cand_ins:
                return None

            cand_ins.sort(
                key=lambda i: (
                    0 if i in f_set else 1,
                    0
                    if (
                        ins_loads[i] < ins_meta[i][0]
                        and ins_units[i] + u.unit_credits <= ins_meta[i][1]
                    )
                    else 1,
                    ins_loads[i],
                    rng.random() if jitter else 0.0,
                    i,
                )
            )

            days = list(unit_base_days[u.unit_id])
            if jitter and len(days) > 1:
                rng.shuffle(days)

            non_lab_rooms = unit_non_lab_rooms[u.unit_id]
            all_rooms = unit_all_rooms[u.unit_id]

            # Phase A: Try preferred non-lab rooms (for lectures) on daytime slots first
            # Phase B: Fallback to all compatible rooms and all valid slots
            room_tiers = (
                [non_lab_rooms, all_rooms]
                if len(non_lab_rooms) < len(all_rooms)
                else [all_rooms]
            )

            for tier_idx, r_list in enumerate(room_tiers):
                rooms_to_try = list(r_list)
                if jitter and len(rooms_to_try) > 1:
                    rng.shuffle(rooms_to_try)
                daytime_only = tier_idx == 0 and len(room_tiers) > 1

                for ins_id in cand_ins:
                    ins_obj = instructors_by_id[ins_id]
                    for d in days:
                        dur = get_duration_slots(d, u.weekly_hours)
                        if dur is None:
                            continue
                        wins = get_windows(ins_obj, d, dur)
                        if wins is not None and not wins:
                            continue
                        ins_busy = ins_occ[(ins_id, d)]
                        starts = get_ordered_starts(dur)
                        for s in starts:
                            e = s + dur
                            if daytime_only and e > 22:
                                continue
                            if not _slot_fits_windows(wins, s, e):
                                continue
                            if any(_intervals_overlap(s, e, bs, be) for bs, be, _ in ins_busy):
                                continue
                            if any(
                                _intervals_overlap(s, e, bs, be)
                                for sec in u.section_codes
                                for bs, be, _ in sec_occ[(sec, d)]
                            ):
                                continue
                            for r_code in rooms_to_try:
                                if not any(
                                    _intervals_overlap(s, e, bs, be)
                                    for bs, be, _ in room_occ[(r_code, d)]
                                ):
                                    return (d, s, r_code, ins_id)
            return None

        def try_one_step_swap(u: SchedulingUnit) -> bool:
            """
            If `u` cannot be placed directly, try evicting 1 conflicting unlocked unit,
            placing `u`, and re-placing the evicted unit elsewhere.
            """
            f_set = unit_forte_set[u.unit_id]
            days = unit_base_days[u.unit_id]
            all_rooms = unit_all_rooms[u.unit_id]

            # Candidate instructors (including those at load cap if evicting 1 of their unlocked units frees a load)
            cand_ins = sorted(
                unit_avail_ins[u.unit_id],
                key=lambda i: (0 if i in f_set else 1, ins_loads[i], i),
            )

            swaps_tried = 0
            for ins_id in cand_ins:
                ins_obj = instructors_by_id[ins_id]
                needs_load_free = not can_take_load(ins_id, u.unit_credits)

                # If instructor is at capacity, only consider evicting one of their own unlocked units
                if needs_load_free:
                    owned_units = [uid for uid, (_, _, _, iid) in placed.items() if iid == ins_id]
                    for blocker_id in owned_units[:4]:
                        if swaps_tried >= 14:
                            return False
                        swaps_tried += 1
                        saved = remove_unit(blocker_id)
                        if can_take_load(ins_id, u.unit_credits):
                            pos_u = find_direct_placement(u, jitter=False)
                            if pos_u is not None:
                                place_unit(u, *pos_u)
                                pos_b = find_direct_placement(units_by_id[blocker_id], jitter=False)
                                if pos_b is not None:
                                    place_unit(units_by_id[blocker_id], *pos_b)
                                    return True
                                remove_unit(u.unit_id)
                        place_unit(units_by_id[blocker_id], *saved)
                    continue

                for d in days:
                    dur = get_duration_slots(d, u.weekly_hours)
                    if dur is None:
                        continue
                    wins = get_windows(ins_obj, d, dur)
                    if wins is not None and not wins:
                        continue
                    for s in get_ordered_starts(dur):
                        e = s + dur
                        if not _slot_fits_windows(wins, s, e):
                            continue

                        # Collect overlapping blockers on instructor and sections
                        blockers: set[Optional[str]] = set()
                        for bs, be, owner in ins_occ[(ins_id, d)]:
                            if _intervals_overlap(s, e, bs, be):
                                blockers.add(owner)
                        for sec in u.section_codes:
                            for bs, be, owner in sec_occ[(sec, d)]:
                                if _intervals_overlap(s, e, bs, be):
                                    blockers.add(owner)
                        if None in blockers or len(blockers) > 1:
                            continue

                        for r_code in all_rooms:
                            r_blockers = set(blockers)
                            for bs, be, owner in room_occ[(r_code, d)]:
                                if _intervals_overlap(s, e, bs, be):
                                    r_blockers.add(owner)
                            if None in r_blockers or len(r_blockers) != 1:
                                continue

                            blocker_id = next(iter(r_blockers))
                            assert blocker_id is not None
                            if swaps_tried >= 14:
                                return False
                            swaps_tried += 1

                            saved = remove_unit(blocker_id)
                            place_unit(u, d, s, r_code, ins_id)
                            pos_b = find_direct_placement(units_by_id[blocker_id], jitter=False)
                            if pos_b is not None:
                                place_unit(units_by_id[blocker_id], *pos_b)
                                return True
                            # Revert swap
                            remove_unit(u.unit_id)
                            place_unit(units_by_id[blocker_id], *saved)
            return False

        # Build unit order for this attempt: attempt 0 is strictly deterministic;
        # later attempts bubble previously stuck units to the front and lightly jitter ties.
        if attempt == 0:
            attempt_order = base_order
        else:
            stuck_set = set(stuck_unit_ids)
            front = [u for u in base_order if u.unit_id in stuck_set]
            rest = [u for u in base_order if u.unit_id not in stuck_set]
            rng.shuffle(front)
            # Lightly perturb within same resource-type tier while keeping PE/Lab/5h early
            rest.sort(
                key=lambda u: (
                    0 if u.is_pe_or_gym else 1,
                    0 if u.requires_lab else 1,
                    -u.weekly_hours,
                    rng.random(),
                )
            )
            attempt_order = front + rest

        current_stuck: list[str] = []
        for u in attempt_order:
            pos = find_direct_placement(u, jitter=(attempt > 0))
            if pos is not None:
                place_unit(u, *pos)
            elif not try_one_step_swap(u):
                current_stuck.append(u.unit_id)

        if len(placed) > len(best_assignment):
            best_assignment = dict(placed)

        if not current_stuck:
            return best_assignment, True

        stuck_unit_ids = current_stuck

    return best_assignment, (len(best_assignment) == len(unlocked_units))


def _materialize_warm_start_blocks(
    semester_id: str,
    locked_blocks: list[dict[str, Any]],
    unlocked_units: list[SchedulingUnit],
    warm_start: Optional[WarmStartAssignment],
    instructors: list[dict[str, Any]],
    rooms: list[dict[str, Any]],
    subjects: list[dict[str, Any]],
    minimal_perturbation: bool = False,
) -> Optional[tuple[list[dict[str, Any]], list[str], int]]:
    """
    Convert a complete `warm_start` assignment into `result_blocks`, tag extra loads,
    and verify 0 CRITICAL/HIGH conflicts via `validate_schedule()`.
    Returns `(result_blocks, resolution_log, blocks_moved)` if verified, else `None`.
    """
    if not warm_start or any(u.unit_id not in warm_start for u in unlocked_units):
        return None

    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}
    instructors_by_id = {i["instructor_id"]: i for i in instructors}

    result_blocks: list[dict[str, Any]] = [dict(b) for b in locked_blocks]
    resolution_log: list[str] = []
    blocks_moved = 0

    for unit in unlocked_units:
        chosen_day, chosen_start, chosen_room, chosen_ins = warm_start[unit.unit_id]
        dur = get_duration_slots(chosen_day, unit.weekly_hours)
        if dur is None:
            return None
        chosen_end = chosen_start + dur

        changed = False
        if minimal_perturbation:
            changes: list[str] = []
            if unit.prev_day != chosen_day or unit.prev_start_slot != chosen_start:
                old_t = (
                    f"{unit.prev_day} {slot_to_time_str(unit.prev_start_slot)}"
                    if unit.prev_day and unit.prev_start_slot is not None
                    else "unscheduled"
                )
                new_t = f"{chosen_day} {slot_to_time_str(chosen_start)}-{slot_to_time_str(chosen_end)}"
                changes.append(f"time {old_t} -> {new_t}")
            if unit.prev_room_code and unit.prev_room_code.upper() != chosen_room:
                changes.append(f"room {unit.prev_room_code} -> {chosen_room}")
            if unit.prev_instructor_id and unit.prev_instructor_id != chosen_ins:
                old_name = instructors_by_id.get(unit.prev_instructor_id, {}).get(
                    "name", unit.prev_instructor_id
                )
                new_name = instructors_by_id.get(chosen_ins, {}).get("name", chosen_ins)
                changes.append(f"instructor {old_name} -> {new_name}")
            if changes:
                changed = True
                blocks_moved += 1
                subj_lbl = "/".join(unit.subject_codes)
                sec_lbl = ", ".join(unit.section_codes)
                resolution_log.append(
                    f"Adjusted {subj_lbl} ({sec_lbl}): {'; '.join(changes)}."
                )

        source = (
            "AI_OPTIMIZED"
            if (minimal_perturbation and changed)
            else (unit.prev_source if minimal_perturbation else "AI_GENERATED")
        )
        result_blocks.append(
            {
                "block_id": unit.block_id,
                "semester_id": semester_id,
                "offering_ids": unit.offering_ids,
                "subject_codes": unit.subject_codes,
                "section_codes": unit.section_codes,
                "combined_enrollee_size": unit.combined_enrollee_size,
                "instructor_id": chosen_ins,
                "room_code": chosen_room,
                "day_pattern": chosen_day,
                "start_slot": chosen_start,
                "end_slot": chosen_end,
                "start_time": slot_to_time_str(chosen_start),
                "end_time": slot_to_time_str(chosen_end),
                "is_locked": False,
                "is_merged": unit.is_merged,
                "merge_reason": unit.merge_reason,
                "source": source,
                "is_extra_load": False,
            }
        )

    tag_extra_load_blocks(result_blocks, subjects_by_code, instructors_by_id)
    conflicts = validate_schedule(result_blocks, instructors, rooms, subjects)
    hard_conflicts = [c for c in conflicts if c.severity in ("CRITICAL", "HIGH")]
    if hard_conflicts:
        return None
    return result_blocks, resolution_log, blocks_moved


def _unit_from_offerings(
    offerings_group: list[dict[str, Any]],
    subjects_by_code: dict[str, dict[str, Any]],
    semester_id: str,
    merge_reason: Optional[MergeReason] = None,
) -> SchedulingUnit:
    subj_codes = list(dict.fromkeys(o["subject_code"].upper() for o in offerings_group))
    sec_codes = list(dict.fromkeys(o["section_code"] for o in offerings_group))
    off_ids = [o["offering_id"] for o in offerings_group]
    subj_objs = [subjects_by_code[c] for c in subj_codes if c in subjects_by_code]
    if not subj_objs:
        raise ValueError(f"Unknown subject code(s) in offerings: {subj_codes}")

    weekly_hours = max(int(s["weekly_hours"]) for s in subj_objs)
    unit_credits = max(int(s["total_units"]) for s in subj_objs)
    requires_lab = any(bool(s.get("requires_lab")) for s in subj_objs)
    is_pe_or_gym = any(bool(s.get("is_pe_or_gym")) for s in subj_objs)
    known_sizes = [
        int(o["enrollee_size"]) for o in offerings_group if o.get("enrollee_size") is not None
    ]
    combined_size: Optional[int] = sum(known_sizes) if known_sizes else None
    is_merged = len(offerings_group) > 1 or merge_reason is not None

    short_tag = uuid.uuid4().hex[:8].upper()
    block_id = f"BLK-{semester_id}-{subj_codes[0]}-{short_tag}"

    return SchedulingUnit(
        unit_id=block_id,
        block_id=block_id,
        offering_ids=off_ids,
        subject_codes=subj_codes,
        section_codes=sec_codes,
        combined_enrollee_size=combined_size,
        weekly_hours=weekly_hours,
        unit_credits=unit_credits,
        requires_lab=requires_lab,
        is_pe_or_gym=is_pe_or_gym,
        is_merged=is_merged,
        merge_reason=merge_reason if is_merged else None,
    )


def _group_unlocked_offerings(
    offerings: list[dict[str, Any]],
    subjects_by_code: dict[str, dict[str, Any]],
    rooms: list[dict[str, Any]],
    semester_id: str,
    enable_auto_merge: bool,
    low_enrollment_threshold: int,
) -> list[SchedulingUnit]:
    """
    Convert unlocked offerings into SchedulingUnits:
    1. Respect explicit `merge_group_id` tags on offerings.
    2. If `enable_auto_merge=True`:
       - Group ungrouped PATHFIT/PE offerings of the same subject code up to M-GYM capacity.
       - Pair ungrouped low-enrollment offerings (`enrollee_size <= threshold`) that have
         equivalent subject codes (`mergeable_equivalents`) and distinct sections if combined
         size fits a compatible room.
    """
    units: list[SchedulingUnit] = []
    explicit_groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
    ungrouped: list[dict[str, Any]] = []

    for off in offerings:
        mg = off.get("merge_group_id")
        if mg:
            explicit_groups[mg].append(off)
        else:
            ungrouped.append(off)

    # 1. Explicit merge groups
    for _, grp in explicit_groups.items():
        first_subj = subjects_by_code.get(grp[0]["subject_code"].upper(), {})
        reason: Optional[MergeReason] = None
        if len(grp) > 1:
            reason = "PATHFIT_SHARED" if first_subj.get("is_pe_or_gym") else "LOW_ENROLLMENT_MERGE"
        units.append(_unit_from_offerings(grp, subjects_by_code, semester_id, merge_reason=reason))

    if not enable_auto_merge:
        for off in ungrouped:
            units.append(_unit_from_offerings([off], subjects_by_code, semester_id))
        return units

    # 2. Auto-merge PATHFIT / PE offerings sharing the same subject code
    gym_caps = [int(r["student_capacity"]) for r in rooms if r["room_type"] == "Gymnasium"]
    max_gym_cap = max(gym_caps) if gym_caps else 150
    pe_by_subj: dict[str, list[dict[str, Any]]] = defaultdict(list)
    remaining: list[dict[str, Any]] = []

    for off in ungrouped:
        subj = subjects_by_code.get(off["subject_code"].upper())
        if subj and subj.get("is_pe_or_gym"):
            pe_by_subj[off["subject_code"].upper()].append(off)
        else:
            remaining.append(off)

    for _, pe_list in pe_by_subj.items():
        bucket: list[dict[str, Any]] = []
        bucket_size = 0
        for off in pe_list:
            raw_sz = off.get("enrollee_size")
            sz = int(raw_sz) if raw_sz is not None else 0
            if bucket and sz > 0 and bucket_size + sz > max_gym_cap:
                reason = "PATHFIT_SHARED" if len(bucket) > 1 else None
                units.append(_unit_from_offerings(bucket, subjects_by_code, semester_id, reason))
                bucket = [off]
                bucket_size = sz
            else:
                bucket.append(off)
                bucket_size += sz
        if bucket:
            reason = "PATHFIT_SHARED" if len(bucket) > 1 else None
            units.append(_unit_from_offerings(bucket, subjects_by_code, semester_id, reason))

    # 3. Auto-merge low-enrollment equivalent subjects across different sections
    max_lec_cap = max(
        (
            int(r["student_capacity"])
            for r in rooms
            if r["room_type"] in ("Lecture", "Special", "Laboratory")
        ),
        default=45,
    )
    max_lab_cap = max(
        (int(r["student_capacity"]) for r in rooms if r["room_type"] == "Laboratory"),
        default=40,
    )

    used_ids: set[str] = set()
    for idx, off_a in enumerate(remaining):
        if off_a["offering_id"] in used_ids:
            continue
        subj_a = subjects_by_code.get(off_a["subject_code"].upper())
        raw_size_a = off_a.get("enrollee_size")
        size_a = int(raw_size_a) if raw_size_a is not None else None

        merged_partner: Optional[dict[str, Any]] = None
        if subj_a and size_a is not None and size_a <= low_enrollment_threshold:
            equiv_a = {c.upper() for c in subj_a.get("mergeable_equivalents", [])}
            equiv_a.add(off_a["subject_code"].upper())
            cap_limit = max_lab_cap if subj_a.get("requires_lab") else max_lec_cap

            for off_b in remaining[idx + 1 :]:
                if off_b["offering_id"] in used_ids:
                    continue
                if off_b["section_code"] == off_a["section_code"]:
                    continue
                raw_size_b = off_b.get("enrollee_size")
                if raw_size_b is None:
                    continue
                size_b = int(raw_size_b)
                if size_b > low_enrollment_threshold:
                    continue
                if size_a + size_b > cap_limit:
                    continue
                code_b = off_b["subject_code"].upper()
                subj_b = subjects_by_code.get(code_b)
                if not subj_b:
                    continue
                if (
                    code_b in equiv_a
                    and bool(subj_b.get("requires_lab")) == bool(subj_a.get("requires_lab"))
                    and int(subj_b["weekly_hours"]) == int(subj_a["weekly_hours"])
                ):
                    merged_partner = off_b
                    break

        if merged_partner is not None:
            used_ids.add(off_a["offering_id"])
            used_ids.add(merged_partner["offering_id"])
            units.append(
                _unit_from_offerings(
                    [off_a, merged_partner],
                    subjects_by_code,
                    semester_id,
                    merge_reason="LOW_ENROLLMENT_MERGE",
                )
            )
        else:
            used_ids.add(off_a["offering_id"])
            units.append(_unit_from_offerings([off_a], subjects_by_code, semester_id))

    return units


def _solve_units_cpsat(
    semester_id: str,
    locked_blocks: list[dict[str, Any]],
    unlocked_units: list[SchedulingUnit],
    instructors: list[dict[str, Any]],
    rooms: list[dict[str, Any]],
    subjects: list[dict[str, Any]],
    minimal_perturbation: bool = False,
    max_time_seconds: float = SOLVER_MAX_TIME_SECONDS,
    num_workers: Optional[int] = None,
    restrict_to_forte: bool = False,
    restrict_lecture_to_non_lab: bool = False,
    use_standard_grid: bool = False,
    optimize_objective: bool = True,
    warm_start: Optional[WarmStartAssignment] = None,
    hint_block_ids: Optional[set[str]] = None,
    plateau_seconds: Optional[float] = None,
) -> tuple[list[dict[str, Any]], str, float, list[str], int, bool]:
    """
    Core Google OR-Tools CP-SAT model shared by fresh schedule generation
    and minimal-perturbation conflict auto-resolution.

    Returns:
      (result_blocks, status_name, elapsed_ms, resolution_log, blocks_moved, pruned_any_unit)
    """
    t0 = time.perf_counter()
    model = cp_model.CpModel()

    instructors_by_id = {i["instructor_id"]: i for i in instructors}
    rooms_by_code = {r["room_code"].upper(): r for r in rooms}
    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}

    room_intervals: dict[tuple[str, str], list[cp_model.IntervalVar]] = defaultdict(list)
    ins_intervals: dict[tuple[str, str], list[cp_model.IntervalVar]] = defaultdict(list)
    sec_intervals: dict[tuple[str, str], list[cp_model.IntervalVar]] = defaultdict(list)

    fixed_ins_loads: dict[str, int] = defaultdict(int)
    fixed_ins_units: dict[str, int] = defaultdict(int)

    # ------------------------------------------------------------------
    # 1. Register Fixed Blocks (Locked + Temporarily Frozen Clean Blocks)
    # ------------------------------------------------------------------
    for idx, blk in enumerate(locked_blocks):
        day = blk["day_pattern"]
        start = int(blk["start_slot"])
        end = int(blk["end_slot"])
        dur = end - start
        room_code = blk["room_code"].upper()
        ins_id = blk["instructor_id"]

        fixed_iv = model.NewFixedSizeIntervalVar(start, dur, f"fix_iv_{idx}")
        room_intervals[(room_code, day)].append(fixed_iv)
        ins_intervals[(ins_id, day)].append(fixed_iv)
        for sec in blk.get("section_codes") or []:
            sec_intervals[(sec, day)].append(fixed_iv)

        fixed_ins_loads[ins_id] += 1
        subj_codes = blk.get("subject_codes") or []
        u_credits = max(
            (int(subjects_by_code[c]["total_units"]) for c in subj_codes if c in subjects_by_code),
            default=3,
        )
        fixed_ins_units[ins_id] += u_credits

    # ------------------------------------------------------------------
    # 2. Create Decision Variables for Unlocked Scheduling Units
    # ------------------------------------------------------------------
    ins_assigned_vars: dict[str, list[cp_model.IntVar]] = defaultdict(list)
    ins_assigned_units: dict[str, list[tuple[cp_model.IntVar, int]]] = defaultdict(list)

    unit_vars: dict[str, dict[str, Any]] = {}
    objective_terms: list[Any] = []
    pruned_any_unit = False

    # Pre-cache instructor raw windows per (ins_id, day_pattern, dur)
    win_cache: dict[tuple[str, DayPattern, int], Optional[list[tuple[int, int]]]] = {}

    def get_cached_windows(
        ins_obj: dict[str, Any], day_pat: DayPattern, dur_slots: int
    ) -> Optional[list[tuple[int, int]]]:
        key = (ins_obj["instructor_id"], day_pat, dur_slots)
        if key not in win_cache:
            win_cache[key] = _instructor_windows_for_day(ins_obj, day_pat, dur_slots)
        return win_cache[key]

    for u_idx, unit in enumerate(unlocked_units):
        ws_entry = warm_start.get(unit.unit_id) if warm_start else None

        # Compatible rooms (with optional Pass 1 lecture-to-non-lab pruning)
        all_valid_rooms = [
            r["room_code"].upper()
            for r in rooms
            if _room_compatible(r, unit, restrict_lecture_to_non_lab=False)
        ]
        if not all_valid_rooms:
            raise SolverInfeasibleError(
                f"No compatible room with capacity >= {unit.combined_enrollee_size} "
                f"for {'/'.join(unit.subject_codes)} ({', '.join(unit.section_codes)})."
            )

        if restrict_lecture_to_non_lab and not unit.requires_lab and not unit.is_pe_or_gym:
            pruned_rooms = [
                r["room_code"].upper()
                for r in rooms
                if _room_compatible(r, unit, restrict_lecture_to_non_lab=True)
            ]
            if (
                minimal_perturbation
                and unit.prev_room_code
                and unit.prev_room_code.upper() in all_valid_rooms
                and unit.prev_room_code.upper() not in pruned_rooms
            ):
                pruned_rooms.append(unit.prev_room_code.upper())
            if pruned_rooms:
                valid_rooms = pruned_rooms
                if len(valid_rooms) < len(all_valid_rooms):
                    pruned_any_unit = True
            else:
                valid_rooms = all_valid_rooms
        else:
            valid_rooms = all_valid_rooms

        unit_subjs_set = {c.upper() for c in unit.subject_codes}
        forte_instructors = {
            ins["instructor_id"]
            for ins in instructors
            if unit_subjs_set.intersection(c.upper() for c in (ins.get("subject_forte") or []))
        }

        base_days = get_valid_days_for_weekly_hours(unit.weekly_hours)

        # Compute all available instructors and forte-only subset for this unit
        all_avail_instructors: list[str] = []
        forte_avail_instructors: list[str] = []
        all_days_by_ins: dict[str, set[DayPattern]] = {}

        for ins in instructors:
            ins_id = ins["instructor_id"]
            ins_days: set[DayPattern] = set()
            for d in base_days:
                dur = get_duration_slots(d, unit.weekly_hours)
                if dur is not None:
                    wins = get_cached_windows(ins, d, dur)
                    if wins is None or len(wins) > 0:
                        ins_days.add(d)
            if ins_days:
                all_avail_instructors.append(ins_id)
                all_days_by_ins[ins_id] = ins_days
                if ins_id in forte_instructors:
                    forte_avail_instructors.append(ins_id)

        if not all_avail_instructors:
            raise SolverInfeasibleError(
                f"No valid day/time window available among faculty for "
                f"{'/'.join(unit.subject_codes)} ({unit.weekly_hours} hrs/wk)."
            )

        # Pass 1 Instructor Pruning (`restrict_to_forte=True`)
        if restrict_to_forte and forte_avail_instructors:
            selected_set = set(forte_avail_instructors)
            if (
                minimal_perturbation
                and unit.prev_instructor_id
                and unit.prev_instructor_id in all_days_by_ins
            ):
                selected_set.add(unit.prev_instructor_id)
            valid_instructors = [i for i in all_avail_instructors if i in selected_set]
            if len(valid_instructors) < len(all_avail_instructors):
                pruned_any_unit = True
        else:
            valid_instructors = all_avail_instructors

        valid_days_set: set[DayPattern] = set()
        for ins_id in valid_instructors:
            valid_days_set.update(all_days_by_ins[ins_id])
        valid_days: list[DayPattern] = [d for d in base_days if d in valid_days_set]

        if not valid_days:
            raise SolverInfeasibleError(
                f"No valid day/time window available among faculty for "
                f"{'/'.join(unit.subject_codes)} ({unit.weekly_hours} hrs/wk)."
            )

        single_day = len(valid_days) == 1
        single_room = len(valid_rooms) == 1
        single_ins = len(valid_instructors) == 1

        # Day selection + per-day interval (lunch break excluded directly from `start_var` domain)
        is_day: dict[DayPattern, cp_model.IntVar] = {}
        start_var: dict[DayPattern, cp_model.IntVar] = {}
        day_durations: dict[DayPattern, int] = {}
        valid_starts_by_day: dict[DayPattern, list[int]] = {}

        for d in valid_days:
            dur = get_duration_slots(d, unit.weekly_hours)
            assert dur is not None
            day_durations[d] = dur
            all_starts = _all_valid_starts_for_duration(dur)
            if use_standard_grid:
                grid_starts = set(_standard_starts_for_duration(dur))
                # Always include any warm_start start slot so the hint remains valid in Pass 1
                if ws_entry is not None and ws_entry[0] == d and ws_entry[1] in all_starts:
                    grid_starts.add(ws_entry[1])
                if (
                    minimal_perturbation
                    and unit.prev_day == d
                    and unit.prev_start_slot is not None
                    and unit.prev_start_slot in all_starts
                ):
                    grid_starts.add(unit.prev_start_slot)
                valid_starts = sorted(grid_starts)
                if len(valid_starts) < len(all_starts):
                    pruned_any_unit = True
            else:
                valid_starts = all_starts

            valid_starts_by_day[d] = valid_starts

            d_bool = model.NewBoolVar(f"u{u_idx}_day_{d}")
            s_var = model.NewIntVarFromDomain(
                cp_model.Domain.FromValues(valid_starts), f"u{u_idx}_s_{d}"
            )
            if not single_day:
                # Eliminate branching symmetry on inactive day start variables
                model.Add(s_var == valid_starts[0]).OnlyEnforceIf(d_bool.Not())

            iv = model.NewOptionalFixedSizeIntervalVar(s_var, dur, d_bool, f"u{u_idx}_iv_{d}")

            is_day[d] = d_bool
            start_var[d] = s_var

            # Section No-Overlap for every section in this unit (single or merged)
            for sec in unit.section_codes:
                sec_intervals[(sec, d)].append(iv)

            # Mild preference for daytime slots (ending by 06:00 PM = slot 22)
            if optimize_objective and not minimal_perturbation:
                eve_threshold = 22 - dur
                if any(s > eve_threshold for s in valid_starts):
                    is_evening = model.NewBoolVar(f"u{u_idx}_eve_{d}")
                    model.Add(s_var > eve_threshold).OnlyEnforceIf(is_evening)
                    model.Add(s_var <= eve_threshold).OnlyEnforceIf(is_evening.Not())
                    if single_day:
                        objective_terms.append(-2 * is_evening)
                    else:
                        eve_active = model.NewBoolVar(f"u{u_idx}_eve_act_{d}")
                        model.AddBoolAnd([d_bool, is_evening]).OnlyEnforceIf(eve_active)
                        model.AddBoolOr([d_bool.Not(), is_evening.Not()]).OnlyEnforceIf(
                            eve_active.Not()
                        )
                        objective_terms.append(-2 * eve_active)

        model.AddExactlyOne(list(is_day.values()))

        # Room assignment
        assign_room: dict[str, cp_model.IntVar] = {}
        active_rd_vars: dict[tuple[str, DayPattern], cp_model.IntVar] = {}
        for r_code in valid_rooms:
            r_bool = model.NewBoolVar(f"u{u_idx}_rm_{r_code}")
            assign_room[r_code] = r_bool

            # Soft preference: keep non-lab lecture classes in Lecture/Special rooms instead of Labs
            if optimize_objective and not unit.requires_lab and not unit.is_pe_or_gym:
                if rooms_by_code[r_code]["room_type"] == "Laboratory":
                    penalty = -5 if minimal_perturbation else -20
                    objective_terms.append(penalty * r_bool)

            for d in valid_days:
                dur = day_durations[d]
                if single_day:
                    active_rd = r_bool
                elif single_room:
                    active_rd = is_day[d]
                else:
                    active_rd = model.NewBoolVar(f"u{u_idx}_rd_{r_code}_{d}")
                    model.AddBoolAnd([is_day[d], r_bool]).OnlyEnforceIf(active_rd)
                    model.AddBoolOr([is_day[d].Not(), r_bool.Not()]).OnlyEnforceIf(active_rd.Not())
                    active_rd_vars[(r_code, d)] = active_rd

                r_iv = model.NewOptionalFixedSizeIntervalVar(
                    start_var[d], dur, active_rd, f"u{u_idx}_riv_{r_code}_{d}"
                )
                room_intervals[(r_code, d)].append(r_iv)

        model.AddExactlyOne(list(assign_room.values()))

        # Instructor assignment + raw availability windows + soft subject_forte preference
        assign_ins: dict[str, cp_model.IntVar] = {}
        active_id_vars: dict[tuple[str, DayPattern], cp_model.IntVar] = {}
        win_bool_vars: dict[tuple[str, DayPattern], list[tuple[cp_model.IntVar, int, int]]] = {}

        for ins_id in valid_instructors:
            ins_obj = instructors_by_id[ins_id]
            i_bool = model.NewBoolVar(f"u{u_idx}_ins_{ins_id}")
            assign_ins[ins_id] = i_bool
            ins_assigned_vars[ins_id].append(i_bool)
            ins_assigned_units[ins_id].append((i_bool, unit.unit_credits))

            # High-priority soft constraint: strongly prefer instructors listing the subject in forte
            if optimize_objective and ins_id not in forte_instructors:
                forte_penalty = -200 if minimal_perturbation else -600
                objective_terms.append(forte_penalty * i_bool)

            for d in valid_days:
                dur = day_durations[d]
                windows = get_cached_windows(ins_obj, d, dur)
                if windows is not None and len(windows) == 0:
                    # Instructor unavailable on day d
                    model.Add(is_day[d] + i_bool <= 1)
                else:
                    if single_day:
                        active_id = i_bool
                    elif single_ins:
                        active_id = is_day[d]
                    else:
                        active_id = model.NewBoolVar(f"u{u_idx}_id_{ins_id}_{d}")
                        model.AddBoolAnd([is_day[d], i_bool]).OnlyEnforceIf(active_id)
                        model.AddBoolOr([is_day[d].Not(), i_bool.Not()]).OnlyEnforceIf(
                            active_id.Not()
                        )
                        active_id_vars[(ins_id, d)] = active_id

                    i_iv = model.NewOptionalFixedSizeIntervalVar(
                        start_var[d], dur, active_id, f"u{u_idx}_iiv_{ins_id}_{d}"
                    )
                    ins_intervals[(ins_id, d)].append(i_iv)

                    # Availability window enforcement (unsplit around lunch):
                    # - windows is None (full day 07:00 AM - 09:00 PM): ZERO bound constraints.
                    # - len(windows) == 1: at most 2 direct bounds, ZERO win_bools.
                    # - len(windows) >= 2: create win_bools only for multi-window custom schedules.
                    if windows is not None:
                        if len(windows) == 1:
                            ws, we = windows[0]
                            if ws > MIN_SLOT:
                                model.Add(start_var[d] >= ws).OnlyEnforceIf(active_id)
                            if we < MAX_SLOT:
                                model.Add(start_var[d] <= we - dur).OnlyEnforceIf(active_id)
                        else:
                            win_bools = []
                            wb_entries: list[tuple[cp_model.IntVar, int, int]] = []
                            for w_idx, (ws, we) in enumerate(windows):
                                wb = model.NewBoolVar(f"u{u_idx}_win_{ins_id}_{d}_{w_idx}")
                                if ws > MIN_SLOT:
                                    model.Add(start_var[d] >= ws).OnlyEnforceIf(wb)
                                if we < MAX_SLOT:
                                    model.Add(start_var[d] <= we - dur).OnlyEnforceIf(wb)
                                win_bools.append(wb)
                                wb_entries.append((wb, ws, we))
                            model.Add(sum(win_bools) == active_id)
                            win_bool_vars[(ins_id, d)] = wb_entries

        model.AddExactlyOne(list(assign_ins.values()))

        # Minimal-Perturbation Rewards (Auto-Resolve Mode; skipped in feasibility-only Pass 3)
        if optimize_objective and minimal_perturbation:
            same_slot_var: Optional[cp_model.IntVar] = None
            same_room_var: Optional[cp_model.IntVar] = None
            same_ins_var: Optional[cp_model.IntVar] = None

            if unit.prev_day in is_day and unit.prev_start_slot is not None:
                pd = unit.prev_day
                if unit.prev_start_slot in valid_starts_by_day[pd]:
                    at_prev_start = model.NewBoolVar(f"u{u_idx}_prev_s")
                    model.Add(start_var[pd] == unit.prev_start_slot).OnlyEnforceIf(at_prev_start)
                    model.Add(start_var[pd] != unit.prev_start_slot).OnlyEnforceIf(
                        at_prev_start.Not()
                    )

                    if single_day:
                        same_slot_var = at_prev_start
                    else:
                        same_slot_var = model.NewBoolVar(f"u{u_idx}_same_slot")
                        model.AddBoolAnd([is_day[pd], at_prev_start]).OnlyEnforceIf(same_slot_var)
                        model.AddBoolOr([is_day[pd].Not(), at_prev_start.Not()]).OnlyEnforceIf(
                            same_slot_var.Not()
                        )
                    objective_terms.append(120 * same_slot_var)

            if unit.prev_room_code and unit.prev_room_code.upper() in assign_room:
                same_room_var = assign_room[unit.prev_room_code.upper()]
                objective_terms.append(70 * same_room_var)

            if unit.prev_instructor_id and unit.prev_instructor_id in assign_ins:
                same_ins_var = assign_ins[unit.prev_instructor_id]
                objective_terms.append(70 * same_ins_var)

            if same_slot_var is not None and same_room_var is not None and same_ins_var is not None:
                unchanged = model.NewBoolVar(f"u{u_idx}_unchanged")
                model.AddBoolAnd([same_slot_var, same_room_var, same_ins_var]).OnlyEnforceIf(
                    unchanged
                )
                model.AddBoolOr(
                    [same_slot_var.Not(), same_room_var.Not(), same_ins_var.Not()]
                ).OnlyEnforceIf(unchanged.Not())
                objective_terms.append(1000 * unchanged)

        # ------------------------------------------------------------------
        # Seed CP-SAT with Warm-Start Hints (`warm_start` or `hint_block_ids`)
        # ------------------------------------------------------------------
        hint_tuple: Optional[tuple[DayPattern, int, str, str]] = None
        if ws_entry is not None:
            hint_tuple = ws_entry
        elif (
            hint_block_ids
            and unit.block_id in hint_block_ids
            and unit.prev_day is not None
            and unit.prev_start_slot is not None
            and unit.prev_room_code is not None
            and unit.prev_instructor_id is not None
        ):
            hint_tuple = (
                unit.prev_day,
                unit.prev_start_slot,
                unit.prev_room_code.upper(),
                unit.prev_instructor_id,
            )

        if hint_tuple is not None:
            h_day, h_start, h_room, h_ins = hint_tuple
            day_ok = h_day in is_day and h_start in valid_starts_by_day[h_day]
            room_ok = h_room in assign_room
            ins_ok = h_ins in assign_ins

            if day_ok:
                for d_key, d_var in is_day.items():
                    model.AddHint(d_var, 1 if d_key == h_day else 0)
                    model.AddHint(
                        start_var[d_key],
                        h_start if d_key == h_day else valid_starts_by_day[d_key][0],
                    )
            if room_ok:
                for r_key, r_var in assign_room.items():
                    model.AddHint(r_var, 1 if r_key == h_room else 0)
            if ins_ok:
                for i_key, i_var in assign_ins.items():
                    model.AddHint(i_var, 1 if i_key == h_ins else 0)
            if day_ok and room_ok:
                for (r_key, d_key), ard_var in active_rd_vars.items():
                    model.AddHint(ard_var, 1 if (r_key == h_room and d_key == h_day) else 0)
            if day_ok and ins_ok:
                for (i_key, d_key), aid_var in active_id_vars.items():
                    model.AddHint(aid_var, 1 if (i_key == h_ins and d_key == h_day) else 0)
                for (i_key, d_key), wb_list in win_bool_vars.items():
                    dur_d = day_durations[d_key]
                    matched_one = False
                    for wb_var, ws_lo, we_hi in wb_list:
                        if (
                            i_key == h_ins
                            and d_key == h_day
                            and not matched_one
                            and ws_lo <= h_start
                            and h_start + dur_d <= we_hi
                        ):
                            model.AddHint(wb_var, 1)
                            matched_one = True
                        else:
                            model.AddHint(wb_var, 0)

        unit_vars[unit.unit_id] = {
            "unit": unit,
            "is_day": is_day,
            "start_var": start_var,
            "day_durations": day_durations,
            "assign_room": assign_room,
            "assign_ins": assign_ins,
        }

    # ------------------------------------------------------------------
    # 3. Global No-Overlap Constraints
    # ------------------------------------------------------------------
    for ivs in room_intervals.values():
        if len(ivs) > 1:
            model.AddNoOverlap(ivs)
    for ivs in ins_intervals.values():
        if len(ivs) > 1:
            model.AddNoOverlap(ivs)
    for ivs in sec_intervals.values():
        if len(ivs) > 1:
            model.AddNoOverlap(ivs)

    # ------------------------------------------------------------------
    # 4. Instructor Load & Unit Caps (Hard Caps Always Enforced)
    # ------------------------------------------------------------------
    for ins in instructors:
        ins_id = ins["instructor_id"]
        assigned_load_vars = ins_assigned_vars.get(ins_id, [])
        assigned_unit_pairs = ins_assigned_units.get(ins_id, [])
        base_loads = fixed_ins_loads.get(ins_id, 0)
        base_units = fixed_ins_units.get(ins_id, 0)

        max_reg_loads = int(ins.get("max_regular_loads", 8))
        max_reg_units = max_reg_loads * 3
        emp_type = ins.get("employment_type", "Full-Time")
        allow_extra = bool(ins.get("allow_extra_load", False))

        total_loads_expr = base_loads + sum(assigned_load_vars)
        total_units_expr = base_units + sum(v * u for v, u in assigned_unit_pairs)

        if emp_type == "Part-Time" or not allow_extra:
            # Strict hard cap for Part-Time (<= 5 loads / <= 15 units)
            model.Add(total_loads_expr <= max_reg_loads)
            model.Add(total_units_expr <= max_reg_units)
        else:
            # Full-Time: regular cap 8 loads / 24 units; allow extra load up to +4 loads
            max_ceiling_loads = max(max_reg_loads + 4, base_loads)
            model.Add(total_loads_expr <= max_ceiling_loads)

            if optimize_objective and assigned_load_vars:
                extra_loads = model.NewIntVar(0, max_ceiling_loads, f"extra_loads_{ins_id}")
                model.Add(extra_loads >= total_loads_expr - max_reg_loads)
                objective_terms.append(-150 * extra_loads)

                max_ceiling_units = max(max_ceiling_loads * 6, base_units)
                extra_units = model.NewIntVar(0, max_ceiling_units, f"extra_units_{ins_id}")
                model.Add(extra_units >= total_units_expr - max_reg_units)
                objective_terms.append(-40 * extra_units)

        # Mild load-balancing penalty in fresh generation mode (skipped in Pass 3)
        if optimize_objective and not minimal_perturbation and assigned_load_vars:
            above_mid = model.NewIntVar(0, max(max_reg_loads + 4, base_loads), f"bal_{ins_id}")
            target_mid = max(1, max_reg_loads - 2)
            model.Add(above_mid >= total_loads_expr - target_mid)
            objective_terms.append(-6 * above_mid)

    has_objective = optimize_objective and bool(objective_terms)
    if has_objective:
        model.Maximize(sum(objective_terms))

    # ------------------------------------------------------------------
    # 5. Solve with CP-SAT
    # ------------------------------------------------------------------
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = max(0.5, float(max_time_seconds))
    effective_workers = (
        min(8, max(1, int(num_workers))) if num_workers is not None else SOLVER_NUM_WORKERS
    )
    solver.parameters.num_search_workers = effective_workers
    if has_objective:
        solver.parameters.relative_gap_limit = SOLVER_RELATIVE_GAP_LIMIT

    callback: Optional[_FeasiblePlateauCallback] = None
    if has_objective and plateau_seconds is not None and plateau_seconds > 0:
        callback = _FeasiblePlateauCallback(plateau_seconds=plateau_seconds)

    try:
        if callback is not None:
            status = solver.Solve(model, callback)
        else:
            status = solver.Solve(model)
    finally:
        if callback is not None:
            callback.close()

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    status_name = solver.StatusName(status)

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        raise _NoSolutionError(
            status_name=status_name,
            elapsed_ms=elapsed_ms,
            message=(
                f"CP-SAT solver terminated with status {status_name} ({elapsed_ms} ms). "
                "Check locked block conflicts, instructor availability windows, or room capacities."
            ),
            pruned_any_unit=pruned_any_unit,
        )

    # ------------------------------------------------------------------
    # 6. Extract Solution & Build Resolution Log
    # ------------------------------------------------------------------
    result_blocks: list[dict[str, Any]] = [dict(b) for b in locked_blocks]
    resolution_log: list[str] = []
    blocks_moved = 0

    for u_entry in unit_vars.values():
        unit: SchedulingUnit = u_entry["unit"]
        chosen_day = next(
            d for d, var in u_entry["is_day"].items() if solver.Value(var) == 1
        )
        chosen_start = int(solver.Value(u_entry["start_var"][chosen_day]))
        chosen_end = chosen_start + int(u_entry["day_durations"][chosen_day])
        chosen_room = next(
            r for r, var in u_entry["assign_room"].items() if solver.Value(var) == 1
        )
        chosen_ins = next(
            i for i, var in u_entry["assign_ins"].items() if solver.Value(var) == 1
        )

        changed = False
        if minimal_perturbation:
            changes: list[str] = []
            if unit.prev_day != chosen_day or unit.prev_start_slot != chosen_start:
                old_t = (
                    f"{unit.prev_day} {slot_to_time_str(unit.prev_start_slot)}"
                    if unit.prev_day and unit.prev_start_slot is not None
                    else "unscheduled"
                )
                new_t = f"{chosen_day} {slot_to_time_str(chosen_start)}-{slot_to_time_str(chosen_end)}"
                changes.append(f"time {old_t} -> {new_t}")
            if unit.prev_room_code and unit.prev_room_code.upper() != chosen_room:
                changes.append(f"room {unit.prev_room_code} -> {chosen_room}")
            if unit.prev_instructor_id and unit.prev_instructor_id != chosen_ins:
                old_name = instructors_by_id.get(unit.prev_instructor_id, {}).get(
                    "name", unit.prev_instructor_id
                )
                new_name = instructors_by_id.get(chosen_ins, {}).get("name", chosen_ins)
                changes.append(f"instructor {old_name} -> {new_name}")

            if changes:
                changed = True
                blocks_moved += 1
                subj_lbl = "/".join(unit.subject_codes)
                sec_lbl = ", ".join(unit.section_codes)
                resolution_log.append(
                    f"Adjusted {subj_lbl} ({sec_lbl}): {'; '.join(changes)}."
                )

        source = (
            "AI_OPTIMIZED"
            if (minimal_perturbation and changed)
            else (unit.prev_source if minimal_perturbation else "AI_GENERATED")
        )

        result_blocks.append(
            {
                "block_id": unit.block_id,
                "semester_id": semester_id,
                "offering_ids": unit.offering_ids,
                "subject_codes": unit.subject_codes,
                "section_codes": unit.section_codes,
                "combined_enrollee_size": unit.combined_enrollee_size,
                "instructor_id": chosen_ins,
                "room_code": chosen_room,
                "day_pattern": chosen_day,
                "start_slot": chosen_start,
                "end_slot": chosen_end,
                "start_time": slot_to_time_str(chosen_start),
                "end_time": slot_to_time_str(chosen_end),
                "is_locked": False,
                "is_merged": unit.is_merged,
                "merge_reason": unit.merge_reason,
                "source": source,
                "is_extra_load": False,
            }
        )

    tag_extra_load_blocks(result_blocks, subjects_by_code, instructors_by_id)
    return result_blocks, status_name, elapsed_ms, resolution_log, blocks_moved, pruned_any_unit


def _solve_multi_pass(
    semester_id: str,
    fixed_blocks: list[dict[str, Any]],
    unlocked_units: list[SchedulingUnit],
    instructors: list[dict[str, Any]],
    rooms: list[dict[str, Any]],
    subjects: list[dict[str, Any]],
    minimal_perturbation: bool,
    max_time_seconds: float,
    num_workers: Optional[int],
    warm_start: Optional[WarmStartAssignment] = None,
    warm_start_complete: bool = False,
    hint_block_ids: Optional[set[str]] = None,
    pass1_budget_seconds: Optional[float] = None,
    pass2_budget_seconds: Optional[float] = None,
    pass3_reserve_seconds: Optional[float] = None,
    plateau_seconds: Optional[float] = 1.5,
) -> tuple[list[dict[str, Any]], str, float, list[str], int]:
    """
    Three-Pass Pruning, Warm-Start Hinting & Verified Safety-Net Orchestrator:
      - Pass 1 (Fast Pruned + Standard Period Grid): `restrict_to_forte=True`,
        `restrict_lecture_to_non_lab=True`, `use_standard_grid=True`, `optimize_objective=True`.
      - Pass 2 (Full Relaxed + Full 30-Min Grid): runs only if Pass 1 fails with pruning active;
        widens to all available instructors, all compatible rooms, and all 30-minute offsets.
      - Pass 3 (Feasibility-Only Safety Net): runs only if Pass 2 (or an unpruned Pass 1)
        terminates with UNKNOWN; disables all soft objective terms (`optimize_objective=False`).
      - Verified Warm-Start Fallback: if CP-SAT still terminates with UNKNOWN after Pass 3 and
        `warm_start` placed 100% of `unlocked_units` with 0 CRITICAL/HIGH conflicts confirmed by
        `validate_schedule()`, returns the verified warm-start schedule with `status="FEASIBLE"`.
    """
    t_start = time.perf_counter()
    total_budget = max(1.5, float(max_time_seconds))

    p1_limit = (
        pass1_budget_seconds
        if pass1_budget_seconds is not None
        else min(PASS1_MAX_TIME_SECONDS, max(1.5, total_budget * (8.0 / 30.0)))
    )
    p2_cap = (
        pass2_budget_seconds
        if pass2_budget_seconds is not None
        else min(PASS2_MAX_TIME_SECONDS, max(2.0, total_budget * (14.0 / 30.0)))
    )
    p3_reserve = (
        pass3_reserve_seconds
        if pass3_reserve_seconds is not None
        else min(PASS3_MAX_TIME_SECONDS, max(1.5, total_budget * (8.0 / 30.0)))
    )

    # ------------------------------------------------------------------
    # Pass 1: Fast Pruned Pass (forte-first + non-lab lectures + standard period grid)
    # ------------------------------------------------------------------
    run_pass2 = True
    try:
        blocks, status_name, _, res_log, moved, _ = _solve_units_cpsat(
            semester_id=semester_id,
            locked_blocks=fixed_blocks,
            unlocked_units=unlocked_units,
            instructors=instructors,
            rooms=rooms,
            subjects=subjects,
            minimal_perturbation=minimal_perturbation,
            max_time_seconds=p1_limit,
            num_workers=num_workers,
            restrict_to_forte=True,
            restrict_lecture_to_non_lab=True,
            use_standard_grid=True,
            optimize_objective=True,
            warm_start=warm_start,
            hint_block_ids=hint_block_ids,
            plateau_seconds=plateau_seconds,
        )
        total_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
        return blocks, status_name, total_ms, res_log, moved
    except _NoSolutionError as exc:
        if not exc.pruned_any_unit:
            if exc.status_name == "INFEASIBLE":
                raise SolverInfeasibleError(str(exc)) from exc
            run_pass2 = False

    # ------------------------------------------------------------------
    # Pass 2: Full Relaxed Pass (all instructors + lab rooms + all 30-min starts)
    # ------------------------------------------------------------------
    if run_pass2:
        elapsed_s = time.perf_counter() - t_start
        p2_limit = max(1.5, min(p2_cap, max(1.5, total_budget - elapsed_s - p3_reserve)))
        try:
            blocks, status_name, _, res_log, moved, _ = _solve_units_cpsat(
                semester_id=semester_id,
                locked_blocks=fixed_blocks,
                unlocked_units=unlocked_units,
                instructors=instructors,
                rooms=rooms,
                subjects=subjects,
                minimal_perturbation=minimal_perturbation,
                max_time_seconds=p2_limit,
                num_workers=num_workers,
                restrict_to_forte=False,
                restrict_lecture_to_non_lab=False,
                use_standard_grid=False,
                optimize_objective=True,
                warm_start=warm_start,
                hint_block_ids=hint_block_ids,
                plateau_seconds=plateau_seconds,
            )
            total_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
            return blocks, status_name, total_ms, res_log, moved
        except _NoSolutionError as exc:
            if exc.status_name != "UNKNOWN":
                raise SolverInfeasibleError(str(exc)) from exc

    # ------------------------------------------------------------------
    # Pass 3: Feasibility-Only Safety Net (no soft objective / no Maximize)
    # ------------------------------------------------------------------
    elapsed_s = time.perf_counter() - t_start
    p3_limit = max(p3_reserve, total_budget - elapsed_s)
    try:
        blocks, status_name, _, res_log, moved, _ = _solve_units_cpsat(
            semester_id=semester_id,
            locked_blocks=fixed_blocks,
            unlocked_units=unlocked_units,
            instructors=instructors,
            rooms=rooms,
            subjects=subjects,
            minimal_perturbation=minimal_perturbation,
            max_time_seconds=p3_limit,
            num_workers=num_workers,
            restrict_to_forte=False,
            restrict_lecture_to_non_lab=False,
            use_standard_grid=False,
            optimize_objective=False,
            warm_start=warm_start,
            hint_block_ids=hint_block_ids,
            plateau_seconds=None,
        )
        total_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
        return blocks, status_name, total_ms, res_log, moved
    except _NoSolutionError as exc:
        # Verified Warm-Start Safety Net: never fail with UNKNOWN if we already built a
        # 100%-complete, 0-CRITICAL/HIGH-conflict schedule verified by `validate_schedule()`.
        if exc.status_name == "UNKNOWN" and warm_start_complete and warm_start is not None:
            verified = _materialize_warm_start_blocks(
                semester_id=semester_id,
                locked_blocks=fixed_blocks,
                unlocked_units=unlocked_units,
                warm_start=warm_start,
                instructors=instructors,
                rooms=rooms,
                subjects=subjects,
                minimal_perturbation=minimal_perturbation,
            )
            if verified is not None:
                v_blocks, v_log, v_moved = verified
                total_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
                return v_blocks, "FEASIBLE", total_ms, v_log, v_moved
        raise SolverInfeasibleError(str(exc)) from exc


def generate_schedule(
    semester_id: str,
    offerings: list[dict[str, Any]],
    existing_blocks: list[dict[str, Any]],
    instructors: list[dict[str, Any]],
    rooms: list[dict[str, Any]],
    subjects: list[dict[str, Any]],
    enable_auto_merge: bool = True,
    low_enrollment_threshold: int = 22,
    max_time_seconds: float = SOLVER_MAX_TIME_SECONDS,
    num_workers: Optional[int] = None,
) -> dict[str, Any]:
    """
    Generate a full conflict-free schedule for `semester_id` while strictly preserving
    every locked block (`is_locked=True`).
    """
    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}

    locked_blocks = [dict(b) for b in existing_blocks if b.get("is_locked")]
    locked_offering_ids: set[str] = set()
    for blk in locked_blocks:
        locked_offering_ids.update(blk.get("offering_ids") or [])

    unlocked_offerings = [
        o for o in offerings if o["offering_id"] not in locked_offering_ids
    ]

    units = _group_unlocked_offerings(
        offerings=unlocked_offerings,
        subjects_by_code=subjects_by_code,
        rooms=rooms,
        semester_id=semester_id,
        enable_auto_merge=enable_auto_merge,
        low_enrollment_threshold=low_enrollment_threshold,
    )

    # Pre-solve feasibility diagnostics (fast actionable errors before CP-SAT)
    _run_presolve_diagnostics(
        locked_blocks=locked_blocks,
        unlocked_units=units,
        instructors=instructors,
        rooms=rooms,
        subjects=subjects,
    )

    # Fast constructive warm-start (< 150 ms) to seed CP-SAT hints & act as verified safety net
    warm_start, warm_start_complete = _build_greedy_warm_start(
        locked_blocks=locked_blocks,
        unlocked_units=units,
        instructors=instructors,
        rooms=rooms,
        subjects_by_code=subjects_by_code,
        max_attempts=15,
        time_budget_seconds=0.15,
    )

    blocks, status_name, elapsed_ms, _, _ = _solve_multi_pass(
        semester_id=semester_id,
        fixed_blocks=locked_blocks,
        unlocked_units=units,
        instructors=instructors,
        rooms=rooms,
        subjects=subjects,
        minimal_perturbation=False,
        max_time_seconds=max_time_seconds,
        num_workers=num_workers,
        warm_start=warm_start,
        warm_start_complete=warm_start_complete,
        plateau_seconds=1.5,
    )

    conflicts = validate_schedule(blocks, instructors, rooms, subjects)
    hard_conflicts = [c for c in conflicts if c.severity in ("CRITICAL", "HIGH")]

    return {
        "semester_id": semester_id,
        "blocks": blocks,
        "conflicts": conflicts,
        "metrics": {
            "status": status_name,
            "solve_time_ms": elapsed_ms,
            "total_blocks": len(blocks),
            "locked_blocks": sum(1 for b in blocks if b.get("is_locked")),
            "merged_blocks": sum(1 for b in blocks if b.get("is_merged")),
            "extra_load_blocks": sum(1 for b in blocks if b.get("is_extra_load")),
            "blocks_moved": 0,
            "conflicts_remaining": len(hard_conflicts),
        },
        "resolution_log": [
            f"Generated {len(blocks)} schedule blocks in {elapsed_ms} ms "
            f"({sum(1 for b in blocks if b.get('is_locked'))} locked preserved, "
            f"{sum(1 for b in blocks if b.get('is_merged'))} merged)."
        ],
    }


def _build_unit_from_block(
    blk: dict[str, Any], subjects_by_code: dict[str, dict[str, Any]]
) -> SchedulingUnit:
    subj_codes = [c.upper() for c in (blk.get("subject_codes") or [])]
    subj_objs = [subjects_by_code[c] for c in subj_codes if c in subjects_by_code]
    if not subj_objs:
        raise SolverInfeasibleError(
            f"Block {blk['block_id']} references unknown subject(s): {subj_codes}"
        )
    return SchedulingUnit(
        unit_id=blk["block_id"],
        block_id=blk["block_id"],
        offering_ids=list(blk.get("offering_ids") or []),
        subject_codes=subj_codes,
        section_codes=list(blk.get("section_codes") or []),
        combined_enrollee_size=(
            int(blk["combined_enrollee_size"])
            if blk.get("combined_enrollee_size") is not None
            else None
        ),
        weekly_hours=max(int(s["weekly_hours"]) for s in subj_objs),
        unit_credits=max(int(s["total_units"]) for s in subj_objs),
        requires_lab=any(bool(s.get("requires_lab")) for s in subj_objs),
        is_pe_or_gym=any(bool(s.get("is_pe_or_gym")) for s in subj_objs),
        is_merged=bool(blk.get("is_merged", False)),
        merge_reason=blk.get("merge_reason"),
        prev_day=blk.get("day_pattern"),
        prev_start_slot=int(blk["start_slot"]),
        prev_room_code=blk.get("room_code"),
        prev_instructor_id=blk.get("instructor_id"),
        prev_source=blk.get("source", "AI_GENERATED"),
    )


def auto_resolve_schedule(
    semester_id: str,
    existing_blocks: list[dict[str, Any]],
    instructors: list[dict[str, Any]],
    rooms: list[dict[str, Any]],
    subjects: list[dict[str, Any]],
    max_time_seconds: float = SOLVER_MAX_TIME_SECONDS,
    num_workers: Optional[int] = None,
) -> dict[str, Any]:
    """
    Fast Two-Stage Minimal-Perturbation CP-SAT Conflict Resolver:
      - Stage 1 (Freeze Non-Conflicting Blocks — 5s budget): keeps all locked blocks and all
        non-conflicting unlocked blocks frozen in place, relocating/reassigning only blocks
        referenced by CRITICAL/HIGH conflicts (with greedy warm-start + 3-pass fallback).
      - Stage 2 (Full Minimal-Perturbation Fallback — remaining budget): runs only if Stage 1
        fails (INFEASIBLE or UNKNOWN); unfreezes unlocked blocks, seeds CP-SAT with
        `model.AddHint(...)` from current non-conflicting assignments, and solves with the
        3-pass fallback + verified warm-start safety net.
    """
    t_total = time.perf_counter()
    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}
    instructors_by_id = {i["instructor_id"]: i for i in instructors}

    # If there are no hard (CRITICAL / HIGH) conflicts, preserve the schedule untouched
    # (soft WARNINGs like INSTRUCTOR_FORTE_MISMATCH or Extra Load must not force moves).
    pre_conflicts = validate_schedule(existing_blocks, instructors, rooms, subjects)
    pre_hard_conflicts = [c for c in pre_conflicts if c.severity in ("CRITICAL", "HIGH")]
    if not pre_hard_conflicts:
        preserved = [dict(b) for b in existing_blocks]
        tag_extra_load_blocks(preserved, subjects_by_code, instructors_by_id)
        return {
            "semester_id": semester_id,
            "blocks": preserved,
            "conflicts": pre_conflicts,
            "metrics": {
                "status": "OPTIMAL",
                "solve_time_ms": 0.0,
                "total_blocks": len(preserved),
                "locked_blocks": sum(1 for b in preserved if b.get("is_locked")),
                "merged_blocks": sum(1 for b in preserved if b.get("is_merged")),
                "extra_load_blocks": sum(1 for b in preserved if b.get("is_extra_load")),
                "blocks_moved": 0,
                "conflicts_remaining": 0,
            },
            "resolution_log": [
                "All schedule blocks already satisfied every hard constraint; 0 changes needed."
            ],
        }

    locked_blocks = [dict(b) for b in existing_blocks if b.get("is_locked")]
    unlocked_blocks = [dict(b) for b in existing_blocks if not b.get("is_locked")]
    all_unlocked_units = [_build_unit_from_block(b, subjects_by_code) for b in unlocked_blocks]

    # Pre-solve feasibility diagnostics on the full unlocked set + locked blocks
    _run_presolve_diagnostics(
        locked_blocks=locked_blocks,
        unlocked_units=all_unlocked_units,
        instructors=instructors,
        rooms=rooms,
        subjects=subjects,
    )

    affected_block_ids: set[str] = {
        bid for c in pre_hard_conflicts for bid in c.affected_block_ids
    }
    conflicting_unlocked = [b for b in unlocked_blocks if b["block_id"] in affected_block_ids]
    clean_unlocked = [b for b in unlocked_blocks if b["block_id"] not in affected_block_ids]

    resolved_blocks: Optional[list[dict[str, Any]]] = None
    status_name = "UNKNOWN"
    resolution_log: list[str] = []
    blocks_moved = 0

    # ------------------------------------------------------------------
    # Stage 1: Freeze Non-Conflicting Blocks & Relocate Only Conflicting Blocks (5s budget)
    # ------------------------------------------------------------------
    if conflicting_unlocked:
        stage1_units = [_build_unit_from_block(b, subjects_by_code) for b in conflicting_unlocked]
        stage1_fixed = locked_blocks + clean_unlocked
        stage1_budget = min(STAGE1_MAX_TIME_SECONDS, max(2.0, max_time_seconds * 0.35))
        stage1_ws, stage1_ws_complete = _build_greedy_warm_start(
            locked_blocks=stage1_fixed,
            unlocked_units=stage1_units,
            instructors=instructors,
            rooms=rooms,
            subjects_by_code=subjects_by_code,
            max_attempts=10,
            time_budget_seconds=0.08,
        )
        try:
            resolved_blocks, status_name, _, resolution_log, blocks_moved = _solve_multi_pass(
                semester_id=semester_id,
                fixed_blocks=stage1_fixed,
                unlocked_units=stage1_units,
                instructors=instructors,
                rooms=rooms,
                subjects=subjects,
                minimal_perturbation=True,
                max_time_seconds=stage1_budget,
                num_workers=num_workers,
                warm_start=stage1_ws,
                warm_start_complete=stage1_ws_complete,
                pass1_budget_seconds=min(2.0, stage1_budget * 0.4),
                pass2_budget_seconds=min(2.0, stage1_budget * 0.4),
                pass3_reserve_seconds=min(1.0, stage1_budget * 0.2),
                plateau_seconds=0.8,
            )
        except SolverInfeasibleError:
            # Stage 1 could not resolve without shifting a non-conflicting block -> Stage 2
            resolved_blocks = None

    # ------------------------------------------------------------------
    # Stage 2: Full Minimal-Perturbation Fallback with Warm-Start Hints
    # ------------------------------------------------------------------
    if resolved_blocks is None:
        hint_ids = {b["block_id"] for b in clean_unlocked}
        elapsed_so_far = time.perf_counter() - t_total
        stage2_budget = max(4.0, max_time_seconds - elapsed_so_far)

        # Build a complete greedy fallback safety net (used only if CP-SAT still times out)
        stage2_ws, stage2_ws_complete = _build_greedy_warm_start(
            locked_blocks=locked_blocks,
            unlocked_units=all_unlocked_units,
            instructors=instructors,
            rooms=rooms,
            subjects_by_code=subjects_by_code,
            max_attempts=15,
            time_budget_seconds=0.15,
        )
        # Prefer preserving clean blocks' exact previous placements in CP-SAT hints
        merged_stage2_hints: WarmStartAssignment = dict(stage2_ws)
        for blk in clean_unlocked:
            merged_stage2_hints[blk["block_id"]] = (
                blk["day_pattern"],
                int(blk["start_slot"]),
                blk["room_code"].upper(),
                blk["instructor_id"],
            )

        try:
            resolved_blocks, status_name, _, resolution_log, blocks_moved = _solve_multi_pass(
                semester_id=semester_id,
                fixed_blocks=locked_blocks,
                unlocked_units=all_unlocked_units,
                instructors=instructors,
                rooms=rooms,
                subjects=subjects,
                minimal_perturbation=True,
                max_time_seconds=stage2_budget,
                num_workers=num_workers,
                warm_start=merged_stage2_hints,
                warm_start_complete=False,
                hint_block_ids=hint_ids,
                plateau_seconds=1.5,
            )
        except SolverInfeasibleError:
            # Safety net: if Stage 2 timed out (UNKNOWN), fall back to verified greedy placement
            if stage2_ws_complete:
                verified = _materialize_warm_start_blocks(
                    semester_id=semester_id,
                    locked_blocks=locked_blocks,
                    unlocked_units=all_unlocked_units,
                    warm_start=stage2_ws,
                    instructors=instructors,
                    rooms=rooms,
                    subjects=subjects,
                    minimal_perturbation=True,
                )
                if verified is not None:
                    resolved_blocks, resolution_log, blocks_moved = verified
                    status_name = "FEASIBLE"
                else:
                    raise
            else:
                raise

    elapsed_ms = round((time.perf_counter() - t_total) * 1000.0, 2)

    if not resolution_log:
        resolution_log = [
            "All schedule blocks already satisfied every hard constraint; 0 changes needed."
        ]

    conflicts = validate_schedule(resolved_blocks, instructors, rooms, subjects)
    hard_conflicts = [c for c in conflicts if c.severity in ("CRITICAL", "HIGH")]

    return {
        "semester_id": semester_id,
        "blocks": resolved_blocks,
        "conflicts": conflicts,
        "metrics": {
            "status": status_name,
            "solve_time_ms": elapsed_ms,
            "total_blocks": len(resolved_blocks),
            "locked_blocks": sum(1 for b in resolved_blocks if b.get("is_locked")),
            "merged_blocks": sum(1 for b in resolved_blocks if b.get("is_merged")),
            "extra_load_blocks": sum(1 for b in resolved_blocks if b.get("is_extra_load")),
            "blocks_moved": blocks_moved,
            "conflicts_remaining": len(hard_conflicts),
        },
        "resolution_log": resolution_log,
    }
