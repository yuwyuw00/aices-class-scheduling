"""
AI-CES v1 — Automated Pytest Verification Suite for CP-SAT Solver & Conflict Validator.

Run with:
  pytest backend/tests/test_solver.py -v
"""

from __future__ import annotations

import copy

import pytest

from backend.models import (
    LUNCH_END_SLOT,
    LUNCH_START_SLOT,
    MAX_SLOT,
    get_duration_slots,
    overlaps_lunch,
    slot_to_time_str,
    time_str_to_slot,
)
from backend.seed import (
    DEFAULT_SEMESTER_ID,
    build_seed_initial_blocks,
    build_seed_instructors,
    build_seed_offerings,
    build_seed_rooms,
    build_seed_subjects,
)
from backend.solver import auto_resolve_schedule, generate_schedule
from backend.validator import compute_instructor_loads, validate_schedule


@pytest.fixture()
def seed_dataset():
    rooms = build_seed_rooms()
    subjects = build_seed_subjects()
    instructors = build_seed_instructors()
    offerings = build_seed_offerings(DEFAULT_SEMESTER_ID)
    initial_blocks = build_seed_initial_blocks(offerings, DEFAULT_SEMESTER_ID)
    return {
        "semester_id": DEFAULT_SEMESTER_ID,
        "rooms": rooms,
        "subjects": subjects,
        "instructors": instructors,
        "offerings": offerings,
        "initial_blocks": initial_blocks,
    }


def test_time_slot_discretization_and_durations():
    assert time_str_to_slot("07:00") == 0
    assert time_str_to_slot("07:00 AM") == 0
    assert time_str_to_slot("12:00 PM") == 10
    assert time_str_to_slot("09:00 PM") == 28
    assert slot_to_time_str(0) == "07:00 AM"
    assert slot_to_time_str(13) == "01:30 PM"
    assert slot_to_time_str(28) == "09:00 PM"

    # Paired days (MTH, TF)
    assert get_duration_slots("MTH", 3) == 3   # 1.5 hrs
    assert get_duration_slots("TF", 5) == 5    # 2.5 hrs
    assert get_duration_slots("MTH", 2) is None  # 2-hr PE only on W/S

    # Single days (W, S)
    assert get_duration_slots("W", 3) == 6     # 3 hrs
    assert get_duration_slots("W", 2) == 4     # 2 hrs (PATHFIT)
    assert get_duration_slots("S", 5) == 10    # 5 hrs lab


def test_seed_initial_locked_and_merged_blocks_are_conflict_free(seed_dataset):
    conflicts = validate_schedule(
        seed_dataset["initial_blocks"],
        seed_dataset["instructors"],
        seed_dataset["rooms"],
        seed_dataset["subjects"],
    )
    hard = [c for c in conflicts if c.severity in ("CRITICAL", "HIGH")]
    assert hard == [], f"Unexpected conflicts in seed initial blocks: {hard}"

    # Verify PATHFIT shared block & GED109/ICT227N low-enrollment merge exist
    by_id = {b["block_id"]: b for b in seed_dataset["initial_blocks"]}
    paf102 = by_id[f"BLK-{DEFAULT_SEMESTER_ID}-LOCK-PAF102"]
    assert paf102["room_code"] == "M-GYM"
    assert paf102["is_merged"] is True
    assert paf102["merge_reason"] == "PATHFIT_SHARED"
    assert set(paf102["section_codes"]) == {"BSCS 1-A", "BSIT 1-A", "BSIT 1-B"}

    techwrit = by_id[f"BLK-{DEFAULT_SEMESTER_ID}-MRG-TECHWRIT"]
    assert techwrit["room_code"] == "M-B401"
    assert techwrit["day_pattern"] == "TF"
    assert techwrit["start_time"] == "09:00 AM"
    assert techwrit["end_time"] == "10:30 AM"
    assert set(techwrit["subject_codes"]) == {"GED109", "ICT227N"}
    assert set(techwrit["section_codes"]) == {"BSCS 2-A", "BSIT 2-A"}


def test_full_ccs_schedule_generation_zero_hard_conflicts(seed_dataset):
    result = generate_schedule(
        semester_id=seed_dataset["semester_id"],
        offerings=seed_dataset["offerings"],
        existing_blocks=seed_dataset["initial_blocks"],
        instructors=seed_dataset["instructors"],
        rooms=seed_dataset["rooms"],
        subjects=seed_dataset["subjects"],
        enable_auto_merge=True,
        max_time_seconds=15.0,
    )

    blocks = result["blocks"]
    hard_conflicts = [c for c in result["conflicts"] if c.severity in ("CRITICAL", "HIGH")]
    assert hard_conflicts == [], f"Generated schedule has hard conflicts: {hard_conflicts}"
    assert result["metrics"]["status"] in ("OPTIMAL", "FEASIBLE")
    assert result["metrics"]["conflicts_remaining"] == 0
    assert all(
        not overlaps_lunch(int(b["start_slot"]), int(b["end_slot"])) for b in blocks
    ), "Generated schedule must never overlap the fixed 12:00 PM – 01:00 PM lunch break"

    # Every offering must appear in exactly one block
    scheduled_offering_ids = [oid for b in blocks for oid in b["offering_ids"]]
    expected_offering_ids = [o["offering_id"] for o in seed_dataset["offerings"]]
    assert set(scheduled_offering_ids) == set(expected_offering_ids)
    assert len(scheduled_offering_ids) == len(expected_offering_ids)

    # All locked blocks must remain completely immutable
    initial_locked = {
        b["block_id"]: b for b in seed_dataset["initial_blocks"] if b["is_locked"]
    }
    generated_by_id = {b["block_id"]: b for b in blocks}
    for bid, orig in initial_locked.items():
        cur = generated_by_id[bid]
        assert cur["is_locked"] is True
        assert cur["day_pattern"] == orig["day_pattern"]
        assert cur["start_slot"] == orig["start_slot"]
        assert cur["end_slot"] == orig["end_slot"]
        assert cur["room_code"] == orig["room_code"]
        assert cur["instructor_id"] == orig["instructor_id"]

    # No block ends after 9:00 PM (slot 28)
    assert all(0 <= b["start_slot"] < b["end_slot"] <= MAX_SLOT for b in blocks)

    # Part-Time instructors strictly capped at <= 5 loads / <= 15 units
    subj_map = {s["subject_code"]: s for s in seed_dataset["subjects"]}
    ins_map = {i["instructor_id"]: i for i in seed_dataset["instructors"]}
    loads = compute_instructor_loads(blocks, subj_map, ins_map)
    for ins in seed_dataset["instructors"]:
        if ins["employment_type"] == "Part-Time":
            st = loads[ins["instructor_id"]]
            assert st["current_loads"] <= 5
            assert st["current_units"] <= 15


def test_merged_block_prevents_section_overlap_in_validator(seed_dataset):
    blocks = copy.deepcopy(seed_dataset["initial_blocks"])
    # Add an artificial BSIT 2-A class overlapping the merged GED109/ICT227N block (TF 09:00-10:30 AM, slots 4..7)
    blocks.append(
        {
            "block_id": "BLK-TEST-OVERLAP-IT2A",
            "semester_id": DEFAULT_SEMESTER_ID,
            "offering_ids": ["OFF-TEST-IT2A"],
            "subject_codes": ["ICT222N"],
            "section_codes": ["BSIT 2-A"],
            "combined_enrollee_size": 35,
            "instructor_id": "INS-02",
            "room_code": "M-B403",
            "day_pattern": "TF",
            "start_slot": 4,
            "end_slot": 9,
            "start_time": "09:00 AM",
            "end_time": "11:30 AM",
            "is_locked": False,
            "is_merged": False,
            "merge_reason": None,
            "source": "MANUAL_OVERRIDE",
            "is_extra_load": False,
        }
    )

    conflicts = validate_schedule(
        blocks,
        seed_dataset["instructors"],
        seed_dataset["rooms"],
        seed_dataset["subjects"],
    )
    types = {c.type for c in conflicts}
    assert "SECTION_DOUBLE_BOOKED" in types


def test_minimal_perturbation_auto_resolve_preserves_locked_and_fixes_collisions(seed_dataset):
    # Generate a clean baseline schedule on a focused subset (First & Second Year BSCS/BSIT)
    subset_offerings = [
        o for o in seed_dataset["offerings"] if o["year_level"] in (1, 2)
    ]
    subset_off_ids = {o["offering_id"] for o in subset_offerings}
    subset_initial = [
        b
        for b in seed_dataset["initial_blocks"]
        if all(oid in subset_off_ids for oid in b["offering_ids"])
    ]

    gen = generate_schedule(
        semester_id=seed_dataset["semester_id"],
        offerings=subset_offerings,
        existing_blocks=subset_initial,
        instructors=seed_dataset["instructors"],
        rooms=seed_dataset["rooms"],
        subjects=seed_dataset["subjects"],
        enable_auto_merge=True,
        max_time_seconds=10.0,
    )
    baseline = copy.deepcopy(gen["blocks"])

    # Pick two unlocked blocks and intentionally collide the second onto the first (same room, day, start, instructor)
    unlocked = [b for b in baseline if not b["is_locked"] and not b["is_merged"]]
    target_a = unlocked[0]
    target_b = next(
        b
        for b in unlocked[1:]
        if (b["end_slot"] - b["start_slot"]) == (target_a["end_slot"] - target_a["start_slot"])
        or b["day_pattern"] == target_a["day_pattern"]
    )
    dur_b = target_b["end_slot"] - target_b["start_slot"]
    target_b["day_pattern"] = target_a["day_pattern"]
    target_b["start_slot"] = target_a["start_slot"]
    target_b["end_slot"] = min(MAX_SLOT, target_a["start_slot"] + dur_b)
    target_b["room_code"] = target_a["room_code"]
    target_b["instructor_id"] = target_a["instructor_id"]
    target_b["source"] = "MANUAL_OVERRIDE"

    pre_conflicts = validate_schedule(
        baseline,
        seed_dataset["instructors"],
        seed_dataset["rooms"],
        seed_dataset["subjects"],
    )
    pre_hard = [c for c in pre_conflicts if c.severity in ("CRITICAL", "HIGH")]
    assert len(pre_hard) >= 2  # At least ROOM_DOUBLE_BOOKED + INSTRUCTOR_DOUBLE_BOOKED

    # Run CP-SAT Minimal-Perturbation Auto-Resolve
    resolved = auto_resolve_schedule(
        semester_id=seed_dataset["semester_id"],
        existing_blocks=baseline,
        instructors=seed_dataset["instructors"],
        rooms=seed_dataset["rooms"],
        subjects=seed_dataset["subjects"],
        max_time_seconds=10.0,
    )

    post_hard = [c for c in resolved["conflicts"] if c.severity in ("CRITICAL", "HIGH")]
    assert post_hard == [], f"Auto-resolve left unresolved hard conflicts: {post_hard}"
    assert resolved["metrics"]["conflicts_remaining"] == 0
    assert resolved["metrics"]["blocks_moved"] >= 1
    assert len(resolved["resolution_log"]) >= 1

    # Verify minimal perturbation: majority of non-conflicting unlocked blocks stayed completely untouched
    before_by_id = {b["block_id"]: b for b in baseline}
    after_by_id = {b["block_id"]: b for b in resolved["blocks"]}

    # Locked blocks 100% immutable
    for bid, orig in before_by_id.items():
        if orig["is_locked"]:
            cur = after_by_id[bid]
            assert (cur["day_pattern"], cur["start_slot"], cur["room_code"], cur["instructor_id"]) == (
                orig["day_pattern"],
                orig["start_slot"],
                orig["room_code"],
                orig["instructor_id"],
            )

    # Very few blocks should move (typically just 1-2 colliding blocks out of ~40)
    assert resolved["metrics"]["blocks_moved"] <= 3


def test_part_time_cap_and_full_time_extra_load_tagging():
    rooms = [
        {"room_code": "M-B101", "room_type": "Lecture", "student_capacity": 50},
        {"room_code": "M-B102", "room_type": "Lecture", "student_capacity": 50},
    ]
    subjects = [
        {
            "subject_code": "GED105",
            "subject_name": "Readings in Philippine History",
            "subject_area": "College of Arts, Sciences, and Education",
            "lec_units": 3,
            "lab_units": 0,
            "total_units": 3,
            "weekly_hours": 3,
            "requires_lab": False,
            "is_pe_or_gym": False,
            "mergeable_equivalents": [],
        }
    ]
    instructors = [
        {
            "instructor_id": "INS-PT",
            "name": "Part-Time Lecturer",
            "employment_type": "Part-Time",
            "max_regular_loads": 5,
            "allow_extra_load": False,
            "subject_forte": ["GED105"],
            "available_days": ["MTH", "TF"],
            "preferred_time_windows": [
                {"day_pattern": "MTH", "start_time": "07:00", "end_time": "21:00"},
                {"day_pattern": "TF", "start_time": "07:00", "end_time": "21:00"},
            ],
        },
        {
            "instructor_id": "INS-FT",
            "name": "Full-Time Professor",
            "employment_type": "Full-Time",
            "max_regular_loads": 8,
            "allow_extra_load": True,
            "subject_forte": ["GED105"],
            "available_days": ["MTH", "TF", "W", "S"],
            "preferred_time_windows": [
                {"day_pattern": "MTH", "start_time": "07:00", "end_time": "21:00"},
                {"day_pattern": "TF", "start_time": "07:00", "end_time": "21:00"},
                {"day_pattern": "W", "start_time": "07:00", "end_time": "21:00"},
                {"day_pattern": "S", "start_time": "07:00", "end_time": "21:00"},
            ],
        },
    ]
    # 14 offerings -> Part-Time can take at most 5 (15 units), Full-Time must take 9 (27 units -> 1 Extra Load!)
    offerings = [
        {
            "offering_id": f"OFF-CAP-{idx:02d}",
            "semester_id": "SEM-TEST",
            "subject_code": "GED105",
            "program": "BSIT",
            "year_level": 1,
            "section": "A",
            "section_code": f"BSIT 1-{idx:02d}",
            "enrollee_size": 30,
            "is_locked": False,
            "merge_group_id": None,
        }
        for idx in range(1, 15)
    ]

    result = generate_schedule(
        semester_id="SEM-TEST",
        offerings=offerings,
        existing_blocks=[],
        instructors=instructors,
        rooms=rooms,
        subjects=subjects,
        enable_auto_merge=False,
        max_time_seconds=10.0,
    )

    blocks = result["blocks"]
    pt_blocks = [b for b in blocks if b["instructor_id"] == "INS-PT"]
    ft_blocks = [b for b in blocks if b["instructor_id"] == "INS-FT"]

    assert len(pt_blocks) <= 5
    assert len(ft_blocks) >= 9
    assert result["metrics"]["extra_load_blocks"] >= 1
    assert any(b["is_extra_load"] for b in ft_blocks)
    assert not any(b["is_extra_load"] for b in pt_blocks)
    assert result["metrics"]["conflicts_remaining"] == 0


def test_split_availability_windows_and_instructor_unavailable_conflict():
    rooms = [{"room_code": "M-B101", "room_type": "Lecture", "student_capacity": 45}]
    subjects = [
        {
            "subject_code": "GED105",
            "subject_name": "Readings in Philippine History",
            "subject_area": "College of Arts, Sciences, and Education",
            "lec_units": 3,
            "lab_units": 0,
            "total_units": 3,
            "weekly_hours": 3,
            "requires_lab": False,
            "is_pe_or_gym": False,
            "mergeable_equivalents": [],
        }
    ]
    # Part-Time instructor with split TF windows: 07:00-08:30 AM (slots 0..3) & 07:30-09:00 PM (slots 25..28)
    instructors = [
        {
            "instructor_id": "INS-SPLIT",
            "name": "Prof. Split Shift",
            "employment_type": "Part-Time",
            "max_regular_loads": 5,
            "allow_extra_load": False,
            "subject_forte": ["GED105"],
            "available_days": ["TF"],
            "preferred_time_windows": [
                {"day_pattern": "TF", "start_time": "07:00", "end_time": "08:30"},
                {"day_pattern": "TF", "start_time": "19:30", "end_time": "21:00"},
            ],
        }
    ]
    offerings = [
        {
            "offering_id": "OFF-SPLIT-1",
            "semester_id": "SEM-SPLIT",
            "subject_code": "GED105",
            "program": "BSCS",
            "year_level": 1,
            "section": "A",
            "section_code": "BSCS 1-A",
            "enrollee_size": 30,
            "is_locked": False,
            "merge_group_id": None,
        },
        {
            "offering_id": "OFF-SPLIT-2",
            "semester_id": "SEM-SPLIT",
            "subject_code": "GED105",
            "program": "BSCS",
            "year_level": 1,
            "section": "B",
            "section_code": "BSCS 1-B",
            "enrollee_size": 30,
            "is_locked": False,
            "merge_group_id": None,
        },
    ]

    result = generate_schedule(
        semester_id="SEM-SPLIT",
        offerings=offerings,
        existing_blocks=[],
        instructors=instructors,
        rooms=rooms,
        subjects=subjects,
        enable_auto_merge=False,
        max_time_seconds=10.0,
    )
    assert result["metrics"]["conflicts_remaining"] == 0
    slot_pairs = sorted((b["start_slot"], b["end_slot"]) for b in result["blocks"])
    assert slot_pairs == [(0, 3), (25, 28)]
    assert any(b["end_time"] == "09:00 PM" for b in result["blocks"])

    # Manual edit into the unavailable midday gap (12:00 PM - 01:30 PM, slots 10..13) must flag INSTRUCTOR_UNAVAILABLE
    bad_blocks = copy.deepcopy(result["blocks"])
    bad_blocks[0]["start_slot"] = 10
    bad_blocks[0]["end_slot"] = 13
    bad_blocks[0]["start_time"] = slot_to_time_str(10)
    bad_blocks[0]["end_time"] = slot_to_time_str(13)
    conflicts = validate_schedule(bad_blocks, instructors, rooms, subjects)
    assert any(c.type == "INSTRUCTOR_UNAVAILABLE" for c in conflicts)


def test_instructor_forte_mismatch_is_soft_warning_and_preserved_by_auto_resolve():
    rooms = [
        {"room_code": "M-B101", "room_type": "Lecture", "student_capacity": 45},
        {"room_code": "M-B102", "room_type": "Lecture", "student_capacity": 45},
    ]
    subjects = [
        {
            "subject_code": "GED105",
            "subject_name": "Readings in Philippine History",
            "subject_area": "College of Arts, Sciences, and Education",
            "lec_units": 3,
            "lab_units": 0,
            "total_units": 3,
            "weekly_hours": 3,
            "requires_lab": False,
            "is_pe_or_gym": False,
            "mergeable_equivalents": [],
        },
        {
            "subject_code": "CSM999X",
            "subject_name": "Special Topics in Quantum Computing",
            "subject_area": "College of Computer Studies",
            "lec_units": 3,
            "lab_units": 0,
            "total_units": 3,
            "weekly_hours": 3,
            "requires_lab": False,
            "is_pe_or_gym": False,
            "mergeable_equivalents": [],
        },
    ]
    instructors = [
        {
            "instructor_id": "INS-A",
            "name": "Prof. Forte Match",
            "employment_type": "Full-Time",
            "max_regular_loads": 8,
            "allow_extra_load": True,
            "subject_forte": ["GED105"],
            "available_days": ["MTH", "TF"],
            "preferred_time_windows": [
                {"day_pattern": "MTH", "start_time": "07:00", "end_time": "17:00"},
                {"day_pattern": "TF", "start_time": "07:00", "end_time": "17:00"},
            ],
        },
        {
            "instructor_id": "INS-B",
            "name": "Prof. General Fallback",
            "employment_type": "Full-Time",
            "max_regular_loads": 8,
            "allow_extra_load": True,
            "subject_forte": ["GED107"],
            "available_days": ["MTH", "TF"],
            "preferred_time_windows": [
                {"day_pattern": "MTH", "start_time": "07:00", "end_time": "17:00"},
                {"day_pattern": "TF", "start_time": "07:00", "end_time": "17:00"},
            ],
        },
    ]
    # CSM999X is not in ANY instructor's subject_forte — solver must still succeed with a WARNING
    offerings = [
        {
            "offering_id": "OFF-FORTE-1",
            "semester_id": "SEM-FORTE",
            "subject_code": "GED105",
            "program": "BSCS",
            "year_level": 1,
            "section": "A",
            "section_code": "BSCS 1-A",
            "enrollee_size": 30,
            "is_locked": False,
            "merge_group_id": None,
        },
        {
            "offering_id": "OFF-FORTE-2",
            "semester_id": "SEM-FORTE",
            "subject_code": "CSM999X",
            "program": "BSCS",
            "year_level": 4,
            "section": "A",
            "section_code": "BSCS 4-A",
            "enrollee_size": 25,
            "is_locked": False,
            "merge_group_id": None,
        },
    ]

    gen = generate_schedule(
        semester_id="SEM-FORTE",
        offerings=offerings,
        existing_blocks=[],
        instructors=instructors,
        rooms=rooms,
        subjects=subjects,
        enable_auto_merge=False,
        max_time_seconds=10.0,
    )
    assert gen["metrics"]["conflicts_remaining"] == 0
    assert len(gen["blocks"]) == 2

    # GED105 must strongly prefer INS-A (who has GED105 in forte)
    ged_block = next(b for b in gen["blocks"] if b["subject_codes"] == ["GED105"])
    assert ged_block["instructor_id"] == "INS-A"

    # CSM999X fell back cleanly and emits INSTRUCTOR_FORTE_MISMATCH with severity == "WARNING"
    forte_warnings = [c for c in gen["conflicts"] if c.type == "INSTRUCTOR_FORTE_MISMATCH"]
    assert len(forte_warnings) == 1
    assert forte_warnings[0].severity == "WARNING"
    assert forte_warnings[0].message.startswith("Warning:")

    # Manual override assigning INS-B (non-forte) to GED105 emits WARNING and is preserved by auto_resolve
    manual_blocks = copy.deepcopy(gen["blocks"])
    manual_ged = next(b for b in manual_blocks if b["subject_codes"] == ["GED105"])
    manual_ged["instructor_id"] = "INS-B"
    manual_ged["source"] = "MANUAL_OVERRIDE"

    manual_conflicts = validate_schedule(manual_blocks, instructors, rooms, subjects)
    assert [c for c in manual_conflicts if c.severity in ("CRITICAL", "HIGH")] == []
    assert all(
        c.severity == "WARNING"
        for c in manual_conflicts
        if c.type == "INSTRUCTOR_FORTE_MISMATCH"
    )

    # Auto-resolve with only WARNINGs must keep manual assignment untouched (0 moves)
    resolved = auto_resolve_schedule(
        semester_id="SEM-FORTE",
        existing_blocks=manual_blocks,
        instructors=instructors,
        rooms=rooms,
        subjects=subjects,
        max_time_seconds=10.0,
    )
    assert resolved["metrics"]["blocks_moved"] == 0
    resolved_ged = next(b for b in resolved["blocks"] if b["subject_codes"] == ["GED105"])
    assert resolved_ged["instructor_id"] == "INS-B"


def test_optional_enrollee_size_schedules_without_overcapacity():
    rooms = [
        {"room_code": "M-B101", "room_type": "Lecture", "student_capacity": 15},
        {"room_code": "M-GYM", "room_type": "Gymnasium", "student_capacity": 150},
    ]
    subjects = [
        {
            "subject_code": "MTH200_BC",
            "subject_name": "Calculus with Analytic Geometry",
            "subject_area": "College of Arts, Sciences, and Education",
            "lec_units": 0,
            "lab_units": 0,
            "total_units": 0,
            "weekly_hours": 3,
            "requires_lab": False,
            "is_pe_or_gym": False,
            "mergeable_equivalents": [],
        },
        {
            "subject_code": "PAF102",
            "subject_name": "PATHFit 2 - Exercise-based Fitness Activities",
            "subject_area": "Physical Education",
            "lec_units": 2,
            "lab_units": 0,
            "total_units": 2,
            "weekly_hours": 2,
            "requires_lab": False,
            "is_pe_or_gym": True,
            "mergeable_equivalents": [],
        },
    ]
    instructors = [
        {
            "instructor_id": "INS-OPT",
            "name": "Prof. Optional Size",
            "employment_type": "Full-Time",
            "max_regular_loads": 8,
            "allow_extra_load": True,
            "subject_forte": ["MTH200_BC", "PAF102"],
            "available_days": ["MTH", "TF", "W"],
            "preferred_time_windows": [
                {"day_pattern": "MTH", "start_time": "07:00", "end_time": "17:00"},
                {"day_pattern": "TF", "start_time": "07:00", "end_time": "17:00"},
                {"day_pattern": "W", "start_time": "07:00", "end_time": "17:00"},
            ],
        }
    ]
    offerings = [
        {
            "offering_id": "OFF-OPT-1",
            "semester_id": "SEM-OPT",
            "subject_code": "MTH200_BC",
            "program": "BSCS",
            "year_level": 1,
            "section": "A",
            "section_code": "BSCS 1-A",
            "enrollee_size": None,
            "is_locked": False,
            "merge_group_id": None,
        },
        {
            "offering_id": "OFF-OPT-2",
            "semester_id": "SEM-OPT",
            "subject_code": "PAF102",
            "program": "BSCS",
            "year_level": 1,
            "section": "A",
            "section_code": "BSCS 1-A",
            "enrollee_size": None,
            "is_locked": False,
            "merge_group_id": None,
        },
    ]

    gen = generate_schedule(
        semester_id="SEM-OPT",
        offerings=offerings,
        existing_blocks=[],
        instructors=instructors,
        rooms=rooms,
        subjects=subjects,
        enable_auto_merge=True,
        max_time_seconds=10.0,
    )
    assert gen["metrics"]["conflicts_remaining"] == 0
    assert len(gen["blocks"]) == 2
    assert all(b["combined_enrollee_size"] is None for b in gen["blocks"])
    assert not any(c.type == "ROOM_OVERCAPACITY" for c in gen["conflicts"])


def test_fixed_lunch_break_hard_constraint_and_auto_resolve(seed_dataset):
    # Boundary checks for 12:00 PM (slot 10) – 01:00 PM (slot 12)
    assert LUNCH_START_SLOT == 10
    assert LUNCH_END_SLOT == 12
    assert overlaps_lunch(7, 10) is False   # Ends exactly at 12:00 PM
    assert overlaps_lunch(12, 15) is False  # Starts exactly at 01:00 PM
    assert overlaps_lunch(9, 12) is True    # 11:30 AM – 01:00 PM
    assert overlaps_lunch(10, 13) is True   # 12:00 PM – 01:30 PM
    assert overlaps_lunch(11, 14) is True   # 12:30 PM – 02:00 PM
    assert overlaps_lunch(8, 13) is True    # 11:00 AM – 01:30 PM (spans across lunch)

    gen = generate_schedule(
        semester_id=seed_dataset["semester_id"],
        offerings=seed_dataset["offerings"],
        existing_blocks=seed_dataset["initial_blocks"],
        instructors=seed_dataset["instructors"],
        rooms=seed_dataset["rooms"],
        subjects=seed_dataset["subjects"],
        enable_auto_merge=True,
        max_time_seconds=15.0,
    )
    assert all(
        not overlaps_lunch(int(b["start_slot"]), int(b["end_slot"])) for b in gen["blocks"]
    )

    # Manually push an unlocked block into the 12:00 PM – 01:00 PM lunch break
    mutated = copy.deepcopy(gen["blocks"])
    target = next(b for b in mutated if not b["is_locked"])
    dur = int(target["end_slot"]) - int(target["start_slot"])
    target["start_slot"] = LUNCH_START_SLOT
    target["end_slot"] = LUNCH_START_SLOT + dur
    target["start_time"] = slot_to_time_str(target["start_slot"])
    target["end_time"] = slot_to_time_str(target["end_slot"])

    pre_conflicts = validate_schedule(
        mutated,
        seed_dataset["instructors"],
        seed_dataset["rooms"],
        seed_dataset["subjects"],
    )
    lunch_conflicts = [c for c in pre_conflicts if c.type == "LUNCH_BREAK_VIOLATION"]
    assert len(lunch_conflicts) == 1
    assert lunch_conflicts[0].severity == "CRITICAL"
    assert target["block_id"] in lunch_conflicts[0].affected_block_ids

    # Auto-resolve must move the block cleanly out of the lunch break
    resolved = auto_resolve_schedule(
        semester_id=seed_dataset["semester_id"],
        blocks=mutated,
        instructors=seed_dataset["instructors"],
        rooms=seed_dataset["rooms"],
        subjects=seed_dataset["subjects"],
        max_time_seconds=15.0,
    )
    assert resolved["metrics"]["conflicts_remaining"] == 0
    assert all(
        not overlaps_lunch(int(b["start_slot"]), int(b["end_slot"]))
        for b in resolved["blocks"]
    )
    assert not any(c.type == "LUNCH_BREAK_VIOLATION" for c in resolved["conflicts"])
