"""
AI-CES v1 — Deterministic Real-Time Conflict Validator.

Checks every hard & soft constraint across a semester's schedule blocks:
1. Room double-booking on the same day_pattern & overlapping slot range
2. Instructor double-booking on the same day_pattern & overlapping slot range
3. Section double-booking across all member section_codes (including merged blocks)
4. Room capacity (`combined_enrollee_size <= room.student_capacity`)
5. Room type compatibility (PE -> Gymnasium, Lab -> Laboratory, Non-PE != Gymnasium)
6. Session duration validity for (day_pattern, weekly_hours) & 07:00 AM–09:00 PM bounds
7. Instructor day availability & preferred time windows (hard CRITICAL); subject_forte (soft WARNING)
8. Instructor load & unit caps:
   - Part-Time: strictly <= 5 loads (15 units) -> CRITICAL if exceeded
   - Full-Time: <= 8 loads (24 units) regular cap; >8 tagged Extra Load (WARNING if
     allow_extra_load=True, CRITICAL if allow_extra_load=False)
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from .models import (
    ConflictItem,
    MAX_SLOT,
    MIN_SLOT,
    get_duration_slots,
    overlaps_lunch,
    slot_to_time_str,
    time_str_to_slot,
)


def slots_overlap(start_a: int, end_a: int, start_b: int, end_b: int) -> bool:
    """Return True if half-open intervals [start_a, end_a) and [start_b, end_b) intersect."""
    return start_a < end_b and start_b < end_a


def block_units(block: dict[str, Any], subjects_by_code: dict[str, dict[str, Any]]) -> int:
    """
    Determine unit weight of a schedule block.
    A merged block (e.g. GED109 + ICT227N or shared PAF102) counts as ONE teaching load
    equal to the primary subject's total_units (max across member subject codes).
    """
    codes = block.get("subject_codes") or []
    units = [int(subjects_by_code[c]["total_units"]) for c in codes if c in subjects_by_code]
    return max(units) if units else 3


def compute_instructor_loads(
    blocks: list[dict[str, Any]],
    subjects_by_code: dict[str, dict[str, Any]],
    instructors_by_id: dict[str, dict[str, Any]],
) -> dict[str, dict[str, int | bool]]:
    """Compute per-instructor load count, total units, regular cap, and extra-load flag."""
    load_counts: dict[str, int] = defaultdict(int)
    unit_totals: dict[str, int] = defaultdict(int)

    for blk in blocks:
        ins_id = blk["instructor_id"]
        load_counts[ins_id] += 1
        unit_totals[ins_id] += block_units(blk, subjects_by_code)

    summary: dict[str, dict[str, int | bool]] = {}
    for ins_id, ins in instructors_by_id.items():
        loads = load_counts.get(ins_id, 0)
        units = unit_totals.get(ins_id, 0)
        max_loads = int(ins.get("max_regular_loads", 8))
        max_units = max_loads * 3
        is_extra = loads > max_loads or units > max_units
        summary[ins_id] = {
            "current_loads": loads,
            "current_units": units,
            "max_regular_loads": max_loads,
            "max_regular_units": max_units,
            "is_extra_load": is_extra,
        }
    return summary


def tag_extra_load_blocks(
    blocks: list[dict[str, Any]],
    subjects_by_code: dict[str, dict[str, Any]],
    instructors_by_id: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Mark blocks belonging to an instructor beyond their regular cap (8 loads / 24 units)
    with `is_extra_load = True` (locked blocks are counted first toward regular load).
    """
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for blk in blocks:
        grouped[blk["instructor_id"]].append(blk)

    for ins_id, ins_blocks in grouped.items():
        ins = instructors_by_id.get(ins_id)
        max_loads = int(ins.get("max_regular_loads", 8)) if ins else 8
        max_units = max_loads * 3
        # Order locked blocks first, then deterministic block_id order
        ordered = sorted(ins_blocks, key=lambda b: (not b.get("is_locked", False), b["block_id"]))
        running_loads = 0
        running_units = 0
        for blk in ordered:
            running_loads += 1
            running_units += block_units(blk, subjects_by_code)
            blk["is_extra_load"] = running_loads > max_loads or running_units > max_units

    return blocks


def _instructor_window_allows(
    instructor: dict[str, Any], day_pattern: str, start_slot: int, end_slot: int
) -> bool:
    all_windows = instructor.get("preferred_time_windows") or []
    if not all_windows:
        return day_pattern in (instructor.get("available_days") or [])
    day_windows = [w for w in all_windows if w.get("day_pattern") == day_pattern]
    if not day_windows:
        return False
    for w in day_windows:
        ws = time_str_to_slot(w["start_time"])
        we = time_str_to_slot(w["end_time"])
        if start_slot >= ws and end_slot <= we:
            return True
    return False


def _format_instructor_windows(instructor: dict[str, Any], day_pattern: str) -> str:
    day_windows = [
        w
        for w in (instructor.get("preferred_time_windows") or [])
        if w.get("day_pattern") == day_pattern
    ]
    if not day_windows:
        return "none"
    return ", ".join(
        f"{slot_to_time_str(time_str_to_slot(w['start_time']))}-"
        f"{slot_to_time_str(time_str_to_slot(w['end_time']))}"
        for w in day_windows
    )


def validate_schedule(
    blocks: list[dict[str, Any]],
    instructors: list[dict[str, Any]],
    rooms: list[dict[str, Any]],
    subjects: list[dict[str, Any]],
) -> list[ConflictItem]:
    """
    Deterministically inspect all schedule blocks and return a list of structured ConflictItem objects.
    """
    conflicts: list[ConflictItem] = []
    instructors_by_id = {i["instructor_id"]: i for i in instructors}
    rooms_by_code = {r["room_code"].upper(): r for r in rooms}
    subjects_by_code = {s["subject_code"].upper(): s for s in subjects}

    # --- 1. Pairwise Overlap Checks (Room, Instructor, Section) ---
    n = len(blocks)
    for i in range(n):
        a = blocks[i]
        a_id = a["block_id"]
        a_day = a["day_pattern"]
        a_start, a_end = int(a["start_slot"]), int(a["end_slot"])
        a_time = f"{slot_to_time_str(a_start)}-{slot_to_time_str(a_end)}"
        a_secs = set(a.get("section_codes") or [])
        a_subjs = "/".join(a.get("subject_codes") or [])

        for j in range(i + 1, n):
            b = blocks[j]
            if b["day_pattern"] != a_day:
                continue
            b_start, b_end = int(b["start_slot"]), int(b["end_slot"])
            if not slots_overlap(a_start, a_end, b_start, b_end):
                continue

            b_id = b["block_id"]
            b_time = f"{slot_to_time_str(b_start)}-{slot_to_time_str(b_end)}"
            b_secs = set(b.get("section_codes") or [])
            b_subjs = "/".join(b.get("subject_codes") or [])

            # Room Collision
            if a["room_code"].upper() == b["room_code"].upper():
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-ROOM-{a_id}-{b_id}",
                        type="ROOM_DOUBLE_BOOKED",
                        severity="CRITICAL",
                        affected_block_ids=[a_id, b_id],
                        message=(
                            f"Room {a['room_code']} is double-booked on {a_day}: "
                            f"{a_subjs} ({a_time}) overlaps with {b_subjs} ({b_time})."
                        ),
                    )
                )

            # Instructor Collision
            if a["instructor_id"] == b["instructor_id"]:
                ins_name = instructors_by_id.get(a["instructor_id"], {}).get(
                    "name", a["instructor_id"]
                )
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-INS-{a_id}-{b_id}",
                        type="INSTRUCTOR_DOUBLE_BOOKED",
                        severity="CRITICAL",
                        affected_block_ids=[a_id, b_id],
                        message=(
                            f"Instructor {ins_name} ({a['instructor_id']}) is double-booked on {a_day}: "
                            f"{a_subjs} ({a['room_code']} {a_time}) overlaps with "
                            f"{b_subjs} ({b['room_code']} {b_time})."
                        ),
                    )
                )

            # Section Collision (works across single & merged blocks)
            shared_sections = sorted(a_secs.intersection(b_secs))
            if shared_sections:
                sec_list = ", ".join(shared_sections)
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-SEC-{a_id}-{b_id}",
                        type="SECTION_DOUBLE_BOOKED",
                        severity="CRITICAL",
                        affected_block_ids=[a_id, b_id],
                        message=(
                            f"Section(s) {sec_list} have overlapping classes on {a_day}: "
                            f"{a_subjs} ({a_time}) conflicts with {b_subjs} ({b_time})."
                        ),
                    )
                )

    # --- 2. Per-Block Constraint Checks ---
    for blk in blocks:
        b_id = blk["block_id"]
        day = blk["day_pattern"]
        start_slot = int(blk["start_slot"])
        end_slot = int(blk["end_slot"])
        dur = end_slot - start_slot
        subj_codes = [c.upper() for c in (blk.get("subject_codes") or [])]
        subj_objs = [subjects_by_code[c] for c in subj_codes if c in subjects_by_code]
        subj_label = "/".join(subj_codes)

        # Operational Bounds (07:00 AM - 09:00 PM)
        if start_slot < MIN_SLOT or end_slot > MAX_SLOT or dur <= 0:
            conflicts.append(
                ConflictItem(
                    conflict_id=f"CONF-TIME-{b_id}",
                    type="INVALID_TIME_BOUNDS",
                    severity="CRITICAL",
                    affected_block_ids=[b_id],
                    message=(
                        f"{subj_label} has invalid slot range [{start_slot}, {end_slot}). "
                        "Classes must fall within 07:00 AM–09:00 PM (slots 0–28)."
                    ),
                )
            )

        # Fixed Lunch Break Rule (12:00 PM - 01:00 PM, slots 10..12)
        if dur > 0 and overlaps_lunch(start_slot, end_slot):
            conflicts.append(
                ConflictItem(
                    conflict_id=f"CONF-LUNCH-{b_id}",
                    type="LUNCH_BREAK_VIOLATION",
                    severity="CRITICAL",
                    affected_block_ids=[b_id],
                    message="Schedule overlaps the fixed 12:00 PM – 01:00 PM lunch break.",
                )
            )

        # Session Duration Rule
        if subj_objs:
            expected_hours = max(int(s["weekly_hours"]) for s in subj_objs)
            expected_slots = get_duration_slots(day, expected_hours)
            if expected_slots is None:
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-DAYPAT-{b_id}",
                        type="INVALID_DAY_PATTERN",
                        severity="CRITICAL",
                        affected_block_ids=[b_id],
                        message=(
                            f"{subj_label} ({expected_hours} hrs/wk) cannot be scheduled on {day}."
                        ),
                    )
                )
            elif dur != expected_slots:
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-DUR-{b_id}",
                        type="INVALID_SESSION_DURATION",
                        severity="HIGH",
                        affected_block_ids=[b_id],
                        message=(
                            f"{subj_label} on {day} spans {dur * 0.5:.1f} hrs, "
                            f"but requires {expected_slots * 0.5:.1f} hrs ({expected_slots} slots)."
                        ),
                    )
                )

        # Room Checks
        room = rooms_by_code.get(blk["room_code"].upper())
        if not room:
            conflicts.append(
                ConflictItem(
                    conflict_id=f"CONF-ROOM-MISSING-{b_id}",
                    type="UNKNOWN_ROOM",
                    severity="CRITICAL",
                    affected_block_ids=[b_id],
                    message=f"Room {blk['room_code']} does not exist in master room inventory.",
                )
            )
        else:
            raw_size = blk.get("combined_enrollee_size")
            cap = int(room["student_capacity"])
            if raw_size is not None and int(raw_size) > cap:
                size = int(raw_size)
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-CAP-{b_id}",
                        type="ROOM_OVERCAPACITY",
                        severity="HIGH",
                        affected_block_ids=[b_id],
                        message=(
                            f"{subj_label} ({', '.join(blk.get('section_codes', []))}) has "
                            f"{size} enrollees, exceeding {room['room_code']} capacity of {cap}."
                        ),
                    )
                )

            requires_pe = any(bool(s.get("is_pe_or_gym")) for s in subj_objs)
            requires_lab = any(bool(s.get("requires_lab")) for s in subj_objs)
            r_type = room["room_type"]

            if requires_pe and r_type != "Gymnasium":
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-PE-ROOM-{b_id}",
                        type="ROOM_TYPE_MISMATCH",
                        severity="CRITICAL",
                        affected_block_ids=[b_id],
                        message=(
                            f"PATHFIT/PE subject {subj_label} must be placed in a Gymnasium "
                            f"(M-GYM), not {room['room_code']} ({r_type})."
                        ),
                    )
                )
            elif not requires_pe and r_type == "Gymnasium":
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-GYM-NONPE-{b_id}",
                        type="ROOM_TYPE_MISMATCH",
                        severity="CRITICAL",
                        affected_block_ids=[b_id],
                        message=(
                            f"Non-PE subject {subj_label} cannot be scheduled in Gymnasium {room['room_code']}."
                        ),
                    )
                )
            elif requires_lab and r_type != "Laboratory":
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-LAB-{b_id}",
                        type="LAB_MISMATCH",
                        severity="CRITICAL",
                        affected_block_ids=[b_id],
                        message=(
                            f"Lab subject {subj_label} requires a Laboratory room, "
                            f"but is assigned to {room['room_code']} ({r_type})."
                        ),
                    )
                )

        # Instructor Checks
        ins = instructors_by_id.get(blk["instructor_id"])
        if not ins:
            conflicts.append(
                ConflictItem(
                    conflict_id=f"CONF-INS-MISSING-{b_id}",
                    type="UNKNOWN_INSTRUCTOR",
                    severity="CRITICAL",
                    affected_block_ids=[b_id],
                    message=f"Instructor {blk['instructor_id']} not found in master faculty records.",
                )
            )
        else:
            if day not in (ins.get("available_days") or []):
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-AVAIL-DAY-{b_id}",
                        type="INSTRUCTOR_UNAVAILABLE",
                        severity="CRITICAL",
                        affected_block_ids=[b_id],
                        message=(
                            f"{ins['name']} ({ins['employment_type']}) is unavailable on {day} "
                            f"(available days: {', '.join(ins.get('available_days') or [])}; "
                            f"subject: {subj_label})."
                        ),
                    )
                )
            elif not _instructor_window_allows(ins, day, start_slot, end_slot):
                allowed_str = _format_instructor_windows(ins, day)
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-AVAIL-WIN-{b_id}",
                        type="INSTRUCTOR_UNAVAILABLE",
                        severity="CRITICAL",
                        affected_block_ids=[b_id],
                        message=(
                            f"{subj_label} ({day} {slot_to_time_str(start_slot)}-"
                            f"{slot_to_time_str(end_slot)}) falls outside {ins['name']}'s "
                            f"available {day} window(s): {allowed_str}."
                        ),
                    )
                )

            forte = {c.upper() for c in (ins.get("subject_forte") or [])}
            if subj_codes and not forte.intersection(subj_codes):
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-FORTE-{b_id}",
                        type="INSTRUCTOR_FORTE_MISMATCH",
                        severity="WARNING",
                        affected_block_ids=[b_id],
                        message=(
                            f"Warning: {ins['name']} does not list {subj_label} in their subject forte."
                        ),
                    )
                )

    # --- 3. Instructor Load & Unit Cap Checks ---
    blocks_by_ins: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for blk in blocks:
        blocks_by_ins[blk["instructor_id"]].append(blk)

    for ins_id, ins_blocks in blocks_by_ins.items():
        ins = instructors_by_id.get(ins_id)
        if not ins:
            continue
        loads = len(ins_blocks)
        units = sum(block_units(b, subjects_by_code) for b in ins_blocks)
        max_loads = int(ins.get("max_regular_loads", 8))
        max_units = max_loads * 3
        allow_extra = bool(ins.get("allow_extra_load", False))
        emp_type = ins.get("employment_type", "Full-Time")

        if loads > max_loads or units > max_units:
            if emp_type == "Part-Time" or not allow_extra:
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-LOAD-CAP-{ins_id}",
                        type="INSTRUCTOR_LOAD_EXCEEDED",
                        severity="CRITICAL",
                        affected_block_ids=[b["block_id"] for b in ins_blocks],
                        message=(
                            f"{ins['name']} ({emp_type}) has {loads} loads ({units} units), "
                            f"exceeding the strict cap of {max_loads} loads ({max_units} units)."
                        ),
                    )
                )
            else:
                conflicts.append(
                    ConflictItem(
                        conflict_id=f"CONF-EXTRA-LOAD-{ins_id}",
                        type="INSTRUCTOR_EXTRA_LOAD",
                        severity="WARNING",
                        affected_block_ids=[b["block_id"] for b in ins_blocks],
                        message=(
                            f"{ins['name']} (Full-Time) carries {loads} loads ({units} units); "
                            f"loads above {max_loads} ({max_units} units) are tagged as Extra Load."
                        ),
                    )
                )

    return conflicts
