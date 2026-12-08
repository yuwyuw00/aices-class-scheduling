"""
AI-CES v1 — Google OR-Tools CP-SAT Timetabling & Minimal-Perturbation Auto-Resolver.

Discretization:
  07:00 AM -> slot 0 ... 09:00 PM -> slot 28 (28 half-hour slots).
  Fixed Lunch Break: 12:00 PM -> slot 10 ... 01:00 PM -> slot 12 (excluded as hard rule).

Performance Optimizations:
  1. Two-Pass Instructor Pruning:
     - Pass 1 (Fast Forte-First Pass): restricts each unit to its `subject_forte`
       instructors (falling back to all available instructors only for units with zero
       matching forte instructors), solving quickly with a tight time budget (<= 8s).
     - Pass 2 (Fallback All-Instructors Pass): runs only if Pass 1 returns INFEASIBLE
       or UNKNOWN, widening all units to all available instructors with a strong soft
       preference for `subject_forte` matches.
  2. Fast Two-Stage `auto_resolve_schedule`:
     - Stage 1 (Freeze Non-Conflicting Blocks): temporarily fixes all non-conflicting
       blocks in place and relocates/reassigns only blocks affected by CRITICAL/HIGH
       conflicts (typically solves in < 1 second).
     - Stage 2 (Full Minimal-Perturbation Fallback): only if Stage 1 is INFEASIBLE,
       unfreezes unlocked blocks, seeds CP-SAT with `model.AddHint(...)` from current
       non-conflicting assignments, and solves with the remaining time budget.
  3. Plateau Early-Stop Callback & Multi-Worker Config:
     - Uses `min(8, os.cpu_count() or 4)` workers and 30.0s default time budget.
     - Once a feasible solution is found and no improvement occurs for a short plateau
       window, returns the best feasible solution cleanly instead of idling.
"""

from __future__ import annotations

import os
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
DEFAULT_NUM_WORKERS: int = min(8, os.cpu_count() or 4)
PASS1_MAX_TIME_SECONDS: float = 8.0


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


def _room_compatible(room: dict[str, Any], unit: SchedulingUnit) -> bool:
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
    # Non-lab lectures may use Lecture, Special, or Laboratory (soft penalty prefers Lecture)
    return r_type in ("Lecture", "Special", "Laboratory")


def _split_window_around_lunch(ws: int, we: int, duration_slots: int) -> list[tuple[int, int]]:
    """Split a [ws, we) availability window around the fixed 12:00 PM–01:00 PM lunch break."""
    sub_windows: list[tuple[int, int]] = []
    morning_end = min(we, LUNCH_START_SLOT)
    if morning_end - ws >= duration_slots:
        sub_windows.append((ws, morning_end))
    afternoon_start = max(ws, LUNCH_END_SLOT)
    if we - afternoon_start >= duration_slots:
        sub_windows.append((afternoon_start, we))
    return sub_windows


def _instructor_windows_for_day(
    instructor: dict[str, Any], day_pattern: DayPattern, duration_slots: int
) -> list[tuple[int, int]]:
    """
    Return tightened (start_min, end_max) availability windows on `day_pattern` that can
    fit `duration_slots` without overlapping the fixed 12:00 PM–01:00 PM lunch break.

    Because CP-SAT `start_var[d]` / `end_var[d]` domains already exclude every lunch-overlapping
    placement, a single raw window spanning noon stays ONE bounding interval instead of
    generating redundant per-half reified boolean variables.
    """
    all_windows = instructor.get("preferred_time_windows") or []
    if not all_windows:
        if day_pattern not in (instructor.get("available_days") or []):
            return []
        subs = _split_window_around_lunch(MIN_SLOT, MAX_SLOT, duration_slots)
        return [(subs[0][0], subs[-1][1])] if subs else []

    raw_windows = [w for w in all_windows if w.get("day_pattern") == day_pattern]
    if not raw_windows:
        return []

    valid: list[tuple[int, int]] = []
    for w in raw_windows:
        ws = time_str_to_slot(w["start_time"])
        we = time_str_to_slot(w["end_time"])
        subs = _split_window_around_lunch(ws, we, duration_slots)
        if subs:
            valid.append((subs[0][0], subs[-1][1]))
    return valid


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
    forte_only: bool = False,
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

    # Pre-cache instructor windows per (ins_id, day_pattern, dur)
    win_cache: dict[tuple[str, DayPattern, int], list[tuple[int, int]]] = {}

    def get_cached_windows(
        ins_obj: dict[str, Any], day_pat: DayPattern, dur_slots: int
    ) -> list[tuple[int, int]]:
        key = (ins_obj["instructor_id"], day_pat, dur_slots)
        if key not in win_cache:
            win_cache[key] = _instructor_windows_for_day(ins_obj, day_pat, dur_slots)
        return win_cache[key]

    for u_idx, unit in enumerate(unlocked_units):
        # Compatible rooms
        valid_rooms = [r["room_code"].upper() for r in rooms if _room_compatible(r, unit)]
        if not valid_rooms:
            raise SolverInfeasibleError(
                f"No compatible room with capacity >= {unit.combined_enrollee_size} "
                f"for {'/'.join(unit.subject_codes)} ({', '.join(unit.section_codes)})."
            )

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
                if dur is not None and get_cached_windows(ins, d, dur):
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

        # Two-Pass Instructor Pruning:
        # In Pass 1 (`forte_only=True`), restrict to matching `subject_forte` instructors
        # (falling back to all available instructors only when zero forte instructors match).
        # In minimal_perturbation mode, also retain `prev_instructor_id` if available so
        # valid manual non-forte overrides are never forced to move.
        if forte_only and forte_avail_instructors:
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

        # Day selection + per-day interval (lunch break excluded directly from domains)
        is_day: dict[DayPattern, cp_model.IntVar] = {}
        start_var: dict[DayPattern, cp_model.IntVar] = {}
        end_var: dict[DayPattern, cp_model.IntVar] = {}

        for d in valid_days:
            dur = get_duration_slots(d, unit.weekly_hours)
            assert dur is not None
            valid_starts = [
                s
                for s in range(MIN_SLOT, MAX_SLOT - dur + 1)
                if not overlaps_lunch(s, s + dur)
            ]
            d_bool = model.NewBoolVar(f"u{u_idx}_day_{d}")
            s_var = model.NewIntVarFromDomain(
                cp_model.Domain.FromValues(valid_starts), f"u{u_idx}_s_{d}"
            )
            e_var = model.NewIntVarFromDomain(
                cp_model.Domain.FromValues([s + dur for s in valid_starts]), f"u{u_idx}_e_{d}"
            )
            iv = model.NewOptionalIntervalVar(s_var, dur, e_var, d_bool, f"u{u_idx}_iv_{d}")

            is_day[d] = d_bool
            start_var[d] = s_var
            end_var[d] = e_var

            # Section No-Overlap for every section in this unit (single or merged)
            for sec in unit.section_codes:
                sec_intervals[(sec, d)].append(iv)

            # Mild preference for daytime slots (ending by 06:00 PM = slot 22)
            if not minimal_perturbation:
                is_evening = model.NewBoolVar(f"u{u_idx}_eve_{d}")
                model.Add(e_var > 22).OnlyEnforceIf(is_evening)
                model.Add(e_var <= 22).OnlyEnforceIf(is_evening.Not())
                eve_active = model.NewBoolVar(f"u{u_idx}_eve_act_{d}")
                model.AddBoolAnd([d_bool, is_evening]).OnlyEnforceIf(eve_active)
                model.AddBoolOr([d_bool.Not(), is_evening.Not()]).OnlyEnforceIf(eve_active.Not())
                objective_terms.append(-2 * eve_active)

        model.AddExactlyOne(list(is_day.values()))

        # Room assignment
        assign_room: dict[str, cp_model.IntVar] = {}
        for r_code in valid_rooms:
            r_bool = model.NewBoolVar(f"u{u_idx}_rm_{r_code}")
            assign_room[r_code] = r_bool

            # Soft preference: keep non-lab lecture classes in Lecture/Special rooms instead of Labs
            if not unit.requires_lab and not unit.is_pe_or_gym:
                if rooms_by_code[r_code]["room_type"] == "Laboratory":
                    penalty = -5 if minimal_perturbation else -20
                    objective_terms.append(penalty * r_bool)

            for d in valid_days:
                dur = get_duration_slots(d, unit.weekly_hours)
                assert dur is not None
                active_rd = model.NewBoolVar(f"u{u_idx}_rd_{r_code}_{d}")
                model.AddBoolAnd([is_day[d], r_bool]).OnlyEnforceIf(active_rd)
                model.AddBoolOr([is_day[d].Not(), r_bool.Not()]).OnlyEnforceIf(active_rd.Not())

                r_iv = model.NewOptionalIntervalVar(
                    start_var[d], dur, end_var[d], active_rd, f"u{u_idx}_riv_{r_code}_{d}"
                )
                room_intervals[(r_code, d)].append(r_iv)

        model.AddExactlyOne(list(assign_room.values()))

        # Instructor assignment + availability windows + soft subject_forte preference
        assign_ins: dict[str, cp_model.IntVar] = {}
        for ins_id in valid_instructors:
            ins_obj = instructors_by_id[ins_id]
            i_bool = model.NewBoolVar(f"u{u_idx}_ins_{ins_id}")
            assign_ins[ins_id] = i_bool
            ins_assigned_vars[ins_id].append(i_bool)
            ins_assigned_units[ins_id].append((i_bool, unit.unit_credits))

            # High-priority soft constraint: strongly prefer instructors listing the subject in forte,
            # while allowing fallback to any available instructor if no forte match is feasible.
            # In minimal_perturbation mode, keep penalty smaller than the unchanged-block bonus so
            # manual non-forte assignments without hard conflicts are preserved.
            if ins_id not in forte_instructors:
                forte_penalty = -200 if minimal_perturbation else -600
                objective_terms.append(forte_penalty * i_bool)

            for d in valid_days:
                dur = get_duration_slots(d, unit.weekly_hours)
                assert dur is not None
                windows = get_cached_windows(ins_obj, d, dur)
                if not windows:
                    # Instructor unavailable on day d
                    model.Add(is_day[d] + i_bool <= 1)
                else:
                    active_id = model.NewBoolVar(f"u{u_idx}_id_{ins_id}_{d}")
                    model.AddBoolAnd([is_day[d], i_bool]).OnlyEnforceIf(active_id)
                    model.AddBoolOr([is_day[d].Not(), i_bool.Not()]).OnlyEnforceIf(active_id.Not())

                    i_iv = model.NewOptionalIntervalVar(
                        start_var[d], dur, end_var[d], active_id, f"u{u_idx}_iiv_{ins_id}_{d}"
                    )
                    ins_intervals[(ins_id, d)].append(i_iv)

                    # Enforce preferred time window containment
                    if len(windows) == 1:
                        ws, we = windows[0]
                        if ws > MIN_SLOT:
                            model.Add(start_var[d] >= ws).OnlyEnforceIf(active_id)
                        if we < MAX_SLOT:
                            model.Add(end_var[d] <= we).OnlyEnforceIf(active_id)
                    else:
                        win_bools = []
                        for w_idx, (ws, we) in enumerate(windows):
                            wb = model.NewBoolVar(f"u{u_idx}_win_{ins_id}_{d}_{w_idx}")
                            model.Add(start_var[d] >= ws).OnlyEnforceIf(wb)
                            model.Add(end_var[d] <= we).OnlyEnforceIf(wb)
                            win_bools.append(wb)
                        model.Add(sum(win_bools) == active_id)

        model.AddExactlyOne(list(assign_ins.values()))

        # Minimal-Perturbation Rewards (Auto-Resolve Mode)
        if minimal_perturbation:
            same_slot_var: Optional[cp_model.IntVar] = None
            same_room_var: Optional[cp_model.IntVar] = None
            same_ins_var: Optional[cp_model.IntVar] = None

            if unit.prev_day in is_day and unit.prev_start_slot is not None:
                pd = unit.prev_day
                dur = get_duration_slots(pd, unit.weekly_hours)
                if (
                    dur is not None
                    and MIN_SLOT <= unit.prev_start_slot <= MAX_SLOT - dur
                    and not overlaps_lunch(unit.prev_start_slot, unit.prev_start_slot + dur)
                ):
                    at_prev_start = model.NewBoolVar(f"u{u_idx}_prev_s")
                    model.Add(start_var[pd] == unit.prev_start_slot).OnlyEnforceIf(at_prev_start)
                    model.Add(start_var[pd] != unit.prev_start_slot).OnlyEnforceIf(
                        at_prev_start.Not()
                    )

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

        # Warm-start CP-SAT with hints from current non-conflicting assignments (Stage 2 fallback)
        if hint_block_ids and unit.block_id in hint_block_ids:
            if unit.prev_day in is_day and unit.prev_start_slot is not None:
                pd = unit.prev_day
                dur_pd = get_duration_slots(pd, unit.weekly_hours)
                if (
                    dur_pd is not None
                    and MIN_SLOT <= unit.prev_start_slot <= MAX_SLOT - dur_pd
                    and not overlaps_lunch(unit.prev_start_slot, unit.prev_start_slot + dur_pd)
                ):
                    for d_key, d_var in is_day.items():
                        model.AddHint(d_var, 1 if d_key == pd else 0)
                    model.AddHint(start_var[pd], unit.prev_start_slot)
                    model.AddHint(end_var[pd], unit.prev_start_slot + dur_pd)
            if unit.prev_room_code and unit.prev_room_code.upper() in assign_room:
                pr = unit.prev_room_code.upper()
                for r_key, r_var in assign_room.items():
                    model.AddHint(r_var, 1 if r_key == pr else 0)
            if unit.prev_instructor_id and unit.prev_instructor_id in assign_ins:
                pi = unit.prev_instructor_id
                for i_key, i_var in assign_ins.items():
                    model.AddHint(i_var, 1 if i_key == pi else 0)

        unit_vars[unit.unit_id] = {
            "unit": unit,
            "is_day": is_day,
            "start_var": start_var,
            "end_var": end_var,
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
    # 4. Instructor Load & Unit Caps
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
            # Full-Time: regular cap 8 loads / 24 units; allow extra load up to +4 loads with heavy penalty
            max_ceiling_loads = max(max_reg_loads + 4, base_loads)
            model.Add(total_loads_expr <= max_ceiling_loads)

            if assigned_load_vars:
                extra_loads = model.NewIntVar(0, max_ceiling_loads, f"extra_loads_{ins_id}")
                model.Add(extra_loads >= total_loads_expr - max_reg_loads)
                objective_terms.append(-150 * extra_loads)

                max_ceiling_units = max(max_ceiling_loads * 6, base_units)
                extra_units = model.NewIntVar(0, max_ceiling_units, f"extra_units_{ins_id}")
                model.Add(extra_units >= total_units_expr - max_reg_units)
                objective_terms.append(-40 * extra_units)

        # Mild load-balancing penalty in fresh generation mode (avoid dumping all classes on 1 instructor)
        if not minimal_perturbation and assigned_load_vars:
            above_mid = model.NewIntVar(0, max(max_reg_loads + 4, base_loads), f"bal_{ins_id}")
            target_mid = max(1, max_reg_loads - 2)
            model.Add(above_mid >= total_loads_expr - target_mid)
            objective_terms.append(-6 * above_mid)

    if objective_terms:
        model.Maximize(sum(objective_terms))

    # ------------------------------------------------------------------
    # 5. Solve with CP-SAT
    # ------------------------------------------------------------------
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = max(0.5, float(max_time_seconds))
    effective_workers = (
        min(8, max(1, int(num_workers)))
        if num_workers is not None
        else min(8, os.cpu_count() or 4)
    )
    solver.parameters.num_search_workers = effective_workers

    callback: Optional[_FeasiblePlateauCallback] = None
    if plateau_seconds is not None and plateau_seconds > 0:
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
        chosen_end = int(solver.Value(u_entry["end_var"][chosen_day]))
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


def _solve_two_pass(
    semester_id: str,
    fixed_blocks: list[dict[str, Any]],
    unlocked_units: list[SchedulingUnit],
    instructors: list[dict[str, Any]],
    rooms: list[dict[str, Any]],
    subjects: list[dict[str, Any]],
    minimal_perturbation: bool,
    max_time_seconds: float,
    num_workers: Optional[int],
    hint_block_ids: Optional[set[str]] = None,
    pass1_cap_seconds: float = PASS1_MAX_TIME_SECONDS,
    plateau_seconds: Optional[float] = 1.5,
) -> tuple[list[dict[str, Any]], str, float, list[str], int]:
    """
    Two-Pass Instructor Pruning Orchestrator:
    - Pass 1 (Fast Forte-First Pass): prunes candidate instructors to `subject_forte` matches
      (falling back per-unit to all available instructors only when zero forte instructors match)
      and solves within `min(pass1_cap_seconds, max_time_seconds * 0.5)`.
    - Pass 2 (Fallback All-Instructors Pass): only runs if Pass 1 returns INFEASIBLE or UNKNOWN,
      widening every unit to all available instructors with a strong soft `subject_forte` bonus
      using the remaining time budget.
    """
    t_start = time.perf_counter()
    pass1_limit = min(pass1_cap_seconds, max(1.0, max_time_seconds * 0.5))

    try:
        blocks, status_name, _, res_log, moved, _ = _solve_units_cpsat(
            semester_id=semester_id,
            locked_blocks=fixed_blocks,
            unlocked_units=unlocked_units,
            instructors=instructors,
            rooms=rooms,
            subjects=subjects,
            minimal_perturbation=minimal_perturbation,
            max_time_seconds=pass1_limit,
            num_workers=num_workers,
            forte_only=True,
            hint_block_ids=hint_block_ids,
            plateau_seconds=plateau_seconds,
        )
        total_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
        return blocks, status_name, total_ms, res_log, moved
    except _NoSolutionError as exc:
        # If Pass 1 proved INFEASIBLE without pruning any instructor, Pass 2 would be identical
        if exc.status_name == "INFEASIBLE" and not exc.pruned_any_unit:
            raise SolverInfeasibleError(str(exc)) from exc

    elapsed_s = time.perf_counter() - t_start
    remaining_s = max(2.0, max_time_seconds - elapsed_s)

    try:
        blocks, status_name, _, res_log, moved, _ = _solve_units_cpsat(
            semester_id=semester_id,
            locked_blocks=fixed_blocks,
            unlocked_units=unlocked_units,
            instructors=instructors,
            rooms=rooms,
            subjects=subjects,
            minimal_perturbation=minimal_perturbation,
            max_time_seconds=remaining_s,
            num_workers=num_workers,
            forte_only=False,
            hint_block_ids=hint_block_ids,
            plateau_seconds=plateau_seconds,
        )
        total_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
        return blocks, status_name, total_ms, res_log, moved
    except _NoSolutionError as exc:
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

    blocks, status_name, elapsed_ms, _, _ = _solve_two_pass(
        semester_id=semester_id,
        fixed_blocks=locked_blocks,
        unlocked_units=units,
        instructors=instructors,
        rooms=rooms,
        subjects=subjects,
        minimal_perturbation=False,
        max_time_seconds=max_time_seconds,
        num_workers=num_workers,
        pass1_cap_seconds=PASS1_MAX_TIME_SECONDS,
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
    - Stage 1 (Freeze Non-Conflicting Blocks): keeps all locked blocks and all
      non-conflicting unlocked blocks frozen in place, relocating/reassigning only
      blocks referenced by CRITICAL/HIGH conflicts (typically < 1 second).
    - Stage 2 (Full Minimal-Perturbation Fallback): only if Stage 1 is INFEASIBLE,
      unfreezes unlocked blocks, seeds CP-SAT with `model.AddHint(...)` from current
      non-conflicting assignments, and solves with Two-Pass Instructor Pruning.
    """
    t_total = time.perf_counter()
    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}
    instructors_by_id = {i["instructor_id"]: i for i in instructors}

    # If there are no hard (CRITICAL / HIGH) conflicts, preserve the schedule untouched
    # (e.g., soft WARNINGs like INSTRUCTOR_FORTE_MISMATCH or Extra Load must not force moves).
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

    # Validate locked blocks against themselves first
    locked_conflicts = [
        c
        for c in validate_schedule(locked_blocks, instructors, rooms, subjects)
        if c.severity == "CRITICAL"
    ]
    if locked_conflicts:
        raise SolverInfeasibleError(
            "Cannot auto-resolve because locked blocks conflict with each other: "
            + "; ".join(c.message for c in locked_conflicts)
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
    # Stage 1: Freeze Non-Conflicting Blocks & Relocate Only Conflicting Blocks
    # ------------------------------------------------------------------
    if conflicting_unlocked:
        stage1_units = [_build_unit_from_block(b, subjects_by_code) for b in conflicting_unlocked]
        stage1_fixed = locked_blocks + clean_unlocked
        stage1_budget = min(PASS1_MAX_TIME_SECONDS, max(2.0, max_time_seconds * 0.4))
        try:
            resolved_blocks, status_name, _, resolution_log, blocks_moved = _solve_two_pass(
                semester_id=semester_id,
                fixed_blocks=stage1_fixed,
                unlocked_units=stage1_units,
                instructors=instructors,
                rooms=rooms,
                subjects=subjects,
                minimal_perturbation=True,
                max_time_seconds=stage1_budget,
                num_workers=num_workers,
                pass1_cap_seconds=min(4.0, stage1_budget * 0.6),
                plateau_seconds=0.8,
            )
        except SolverInfeasibleError:
            # Stage 1 could not resolve without shifting a non-conflicting block -> Stage 2
            resolved_blocks = None

    # ------------------------------------------------------------------
    # Stage 2: Full Minimal-Perturbation Fallback with Warm-Start Hints
    # ------------------------------------------------------------------
    if resolved_blocks is None:
        all_unlocked_units = [_build_unit_from_block(b, subjects_by_code) for b in unlocked_blocks]
        hint_ids = {b["block_id"] for b in clean_unlocked}
        elapsed_so_far = time.perf_counter() - t_total
        stage2_budget = max(3.0, max_time_seconds - elapsed_so_far)

        resolved_blocks, status_name, _, resolution_log, blocks_moved = _solve_two_pass(
            semester_id=semester_id,
            fixed_blocks=locked_blocks,
            unlocked_units=all_unlocked_units,
            instructors=instructors,
            rooms=rooms,
            subjects=subjects,
            minimal_perturbation=True,
            max_time_seconds=stage2_budget,
            num_workers=num_workers,
            hint_block_ids=hint_ids,
            pass1_cap_seconds=min(PASS1_MAX_TIME_SECONDS, stage2_budget * 0.45),
            plateau_seconds=1.5,
        )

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
