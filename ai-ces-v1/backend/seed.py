"""
AI-CES v1 — Authentic Seed Data Generator grounded in
`BSCS Offerings.pdf` and `BSIT Offerings.pdf` (Columban College, Inc. — CCS).

Provides:
- 14 authentic rooms (`M-B101` .. `M-SPCL`, `M-GYM`, `M-A401`)
- 49 authentic BSCS, BSIT, Math, GED, NSTP, and PATHFIT subjects
- 20 instructors (14 Full-Time with 8-load/24-unit regular cap & extra-load support,
  6 Part-Time strictly capped at 5 loads / 15 units)
- Active semester (`AY2026-2027-2ND`) + Archived semester (`AY2025-2026-2ND`)
- All 85 authentic section offerings from BSCS & BSIT Offerings PDFs
- Initial pre-locked institutional blocks (PATHFIT shared M-GYM, GED/REL/FIL/NSTP locks)
  and low-enrollment merge example (`GED109` + `ICT227N` in `M-B401`, TF 09:00 AM–10:30 AM)
"""

from __future__ import annotations

import asyncio
from typing import Any

from motor.motor_asyncio import AsyncIOMotorDatabase

from .database import db_manager
from .models import (
    InstructorCreate,
    RoomCreate,
    ScheduleBlockBase,
    SectionOfferingCreate,
    SemesterCreate,
    SubjectCreate,
    TimeWindow,
    utc_now,
)

DEFAULT_SEMESTER_ID = "AY2026-2027-2ND"
ARCHIVED_SEMESTER_ID = "AY2025-2026-2ND"


def build_seed_rooms() -> list[dict[str, Any]]:
    rooms = [
        # Lecture Rooms
        RoomCreate(room_code="M-B101", room_type="Lecture", student_capacity=50),
        RoomCreate(room_code="M-B102", room_type="Lecture", student_capacity=50),
        RoomCreate(room_code="M-B103", room_type="Lecture", student_capacity=50),
        RoomCreate(room_code="M-B204", room_type="Lecture", student_capacity=50),
        RoomCreate(room_code="M-B301", room_type="Lecture", student_capacity=50),
        # Computer & Networking Laboratories
        RoomCreate(room_code="M-B201", room_type="Laboratory", student_capacity=40),
        RoomCreate(room_code="M-B302", room_type="Laboratory", student_capacity=40),
        RoomCreate(room_code="M-B305", room_type="Laboratory", student_capacity=40),
        RoomCreate(room_code="M-B401", room_type="Laboratory", student_capacity=45),
        RoomCreate(room_code="M-B402", room_type="Laboratory", student_capacity=40),
        RoomCreate(room_code="M-B403", room_type="Laboratory", student_capacity=40),
        RoomCreate(room_code="M-A401", room_type="Laboratory", student_capacity=40),
        # Gymnasium & Special Purpose Room
        RoomCreate(room_code="M-GYM", room_type="Gymnasium", student_capacity=150),
        RoomCreate(room_code="M-SPCL", room_type="Special", student_capacity=40),
    ]
    return [r.model_dump() for r in rooms]


def build_seed_subjects() -> list[dict[str, Any]]:
    subjects = [
        # --- BSCS Core, Major & Bridging Subjects ---
        SubjectCreate(
            subject_code="MTH200_BC",
            subject_name="Calculus with Analytic Geometry",
            program="BSCS",
            lec_units=0,
            lab_units=0,
            total_units=0,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="MTH100_BC",
            subject_name="Advanced Algebra",
            program="BOTH",
            lec_units=0,
            lab_units=0,
            total_units=0,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="CSM111N",
            subject_name="Fundamentals of Programming",
            program="BSCS",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
        ),
        SubjectCreate(
            subject_code="CSM121N",
            subject_name="Intermediate Programming",
            program="BSCS",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
            mergeable_equivalents=["ICT121N"],
        ),
        SubjectCreate(
            subject_code="CSM122N",
            subject_name="Computer Graphics Design",
            program="BSCS",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
        ),
        SubjectCreate(
            subject_code="CSM123N",
            subject_name="Information Management 1",
            program="BSCS",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
            mergeable_equivalents=["ICT123N"],
        ),
        SubjectCreate(
            subject_code="CSM221N",
            subject_name="Object-Oriented Programming",
            program="BSCS",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
            mergeable_equivalents=["ICT221N"],
        ),
        SubjectCreate(
            subject_code="CSM223N",
            subject_name="Applications Development and Emerging Technologies",
            program="BSCS",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
            mergeable_equivalents=["ICT223N"],
        ),
        SubjectCreate(
            subject_code="CSP001E",
            subject_name="Graphics and Visual Computing",
            program="BSCS",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
        ),
        SubjectCreate(
            subject_code="MTH226M",
            subject_name="Discrete Structure 1",
            program="BSCS",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
            mergeable_equivalents=["MTH226N"],
        ),
        SubjectCreate(
            subject_code="CSM321N",
            subject_name="Automata Theory and Formal Languages",
            program="BSCS",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="CSM323N",
            subject_name="Software Engineering",
            program="BSCS",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
        ),
        SubjectCreate(
            subject_code="CSM324N",
            subject_name="Networks and Communication 2",
            program="BSCS",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
            mergeable_equivalents=["ICT324N"],
        ),
        SubjectCreate(
            subject_code="CSM325N",
            subject_name="Social Issues and Professional Practice",
            program="BSCS",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="CSM328N",
            subject_name="Algorithms and Complexity",
            program="BSCS",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="MTH327N",
            subject_name="Differential Equations",
            program="BSCS",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="CSM427M",
            subject_name="Thesis Writing 2",
            program="BSCS",
            lec_units=3,
            lab_units=3,
            total_units=6,
            weekly_hours=5,
            requires_lab=True,
        ),
        # --- BSIT Core & Major Subjects ---
        SubjectCreate(
            subject_code="ICT121N",
            subject_name="Computer Programming 2",
            program="BSIT",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
            mergeable_equivalents=["CSM121N"],
        ),
        SubjectCreate(
            subject_code="ICT122N",
            subject_name="Introduction to Multimedia",
            program="BSIT",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
        ),
        SubjectCreate(
            subject_code="ICT123N",
            subject_name="Information Management 1",
            program="BSIT",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
            mergeable_equivalents=["CSM123N"],
        ),
        SubjectCreate(
            subject_code="ICT214N",
            subject_name="Computer Architecture",
            program="BSIT",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="ICT221N",
            subject_name="Object-Oriented Programming",
            program="BSIT",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
            mergeable_equivalents=["CSM221N"],
        ),
        SubjectCreate(
            subject_code="ICT222N",
            subject_name="Web Systems and Technologies 2",
            program="BSIT",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
        ),
        SubjectCreate(
            subject_code="ICT223N",
            subject_name="Application Development and Emerging Technologies",
            program="BSIT",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
            mergeable_equivalents=["CSM223N"],
        ),
        SubjectCreate(
            subject_code="ICT227N",
            subject_name="Technical Writing for IT",
            program="BSIT",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
            mergeable_equivalents=["GED109"],
        ),
        SubjectCreate(
            subject_code="MTH226N",
            subject_name="Discrete Mathematics",
            program="BSIT",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
            mergeable_equivalents=["MTH226M"],
        ),
        SubjectCreate(
            subject_code="ICT102E",
            subject_name="Introduction to Game Development",
            program="BSIT",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
        ),
        SubjectCreate(
            subject_code="ICT321N",
            subject_name="Network Administration and Maintenance 1",
            program="BSIT",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
        ),
        SubjectCreate(
            subject_code="ICT323N",
            subject_name="Information Assurance and Security",
            program="BSIT",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="ICT324N",
            subject_name="Computer Networking 2",
            program="BSIT",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
            mergeable_equivalents=["CSM324N"],
        ),
        SubjectCreate(
            subject_code="ICT424N",
            subject_name="Computer Networking 4",
            program="BSIT",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
        ),
        SubjectCreate(
            subject_code="ICT427N",
            subject_name="Capstone Project 2",
            program="BSIT",
            lec_units=2,
            lab_units=1,
            total_units=3,
            weekly_hours=5,
            requires_lab=True,
        ),
        # --- Shared Math, Science, GED, Religion, Filipino, NSTP, PATHFIT ---
        SubjectCreate(
            subject_code="PHY124N",
            subject_name="Physics for ICT",
            program="BOTH",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="MTH326N",
            subject_name="Probability and Statistics",
            program="BOTH",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="REL102N",
            subject_name="Christology",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="REL104N",
            subject_name="Christian Morality and the Social Teachings of the Church",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="FIL102N",
            subject_name="Mga Natatanging Diskurso sa Wika at Panitikan",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="GED105",
            subject_name="Readings in Philippine History",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="GED106",
            subject_name="Ethics",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="GED107",
            subject_name="Art Appreciation",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="GED108",
            subject_name="The Contemporary World",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="GED109",
            subject_name="Technical Report Writing",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
            mergeable_equivalents=["ICT227N"],
        ),
        SubjectCreate(
            subject_code="GEE101",
            subject_name="Great Books",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="GEE102",
            subject_name="Environmental Science",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="GEE103",
            subject_name="Gender and Society",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
        ),
        SubjectCreate(
            subject_code="NST102N",
            subject_name="National Service Training Program 2",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
            mergeable_equivalents=["NST102"],
        ),
        SubjectCreate(
            subject_code="NST102",
            subject_name="National Service Training Program 2",
            program="GED",
            lec_units=3,
            lab_units=0,
            total_units=3,
            weekly_hours=3,
            requires_lab=False,
            mergeable_equivalents=["NST102N"],
        ),
        SubjectCreate(
            subject_code="PAF102",
            subject_name="PATHFit 2 - Exercise-based Fitness Activities",
            program="GED",
            lec_units=2,
            lab_units=0,
            total_units=2,
            weekly_hours=2,
            requires_lab=False,
            is_pe_or_gym=True,
        ),
        SubjectCreate(
            subject_code="PAF104",
            subject_name="PATHFit 4: Sports - Basketball/Volleyball",
            program="GED",
            lec_units=2,
            lab_units=0,
            total_units=2,
            weekly_hours=2,
            requires_lab=False,
            is_pe_or_gym=True,
        ),
    ]
    return [s.model_dump() for s in subjects]


def _full_windows(days: list[str], start: str = "07:00", end: str = "21:00") -> list[TimeWindow]:
    return [TimeWindow(day_pattern=d, start_time=start, end_time=end) for d in days]


def build_seed_instructors() -> list[dict[str, Any]]:
    instructors = [
        # --- CCS Computer Science & IT Full-Time Faculty (8 regular loads / 24 units, allow_extra_load=True) ---
        InstructorCreate(
            instructor_id="INS-01",
            name="Dr. Ricardo Mendoza",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["CSM111N", "CSM121N", "CSM221N", "CSM321N", "CSM328N", "CSM427M", "ICT121N", "ICT221N"],
            available_days=["MTH", "TF", "W", "S"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W", "S"], "07:00", "20:00"),
        ),
        InstructorCreate(
            instructor_id="INS-02",
            name="Prof. Clarissa Villanueva",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["CSM122N", "CSP001E", "CSM223N", "CSM323N", "ICT122N", "ICT222N", "ICT223N", "ICT102E"],
            available_days=["MTH", "TF", "W", "S"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W", "S"], "07:00", "20:30"),
        ),
        InstructorCreate(
            instructor_id="INS-03",
            name="Engr. Marco Antonio Reyes",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["CSM324N", "ICT324N", "ICT424N", "ICT321N", "ICT323N", "ICT214N", "ICT427N"],
            available_days=["MTH", "TF", "W", "S"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W", "S"], "07:00", "20:30"),
        ),
        InstructorCreate(
            instructor_id="INS-04",
            name="Prof. Angelica Bautista",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["CSM123N", "ICT123N", "CSM223N", "ICT223N", "CSM325N", "ICT227N", "GED109", "ICT427N", "CSM427M"],
            available_days=["MTH", "TF", "W", "S"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W", "S"], "07:00", "20:00"),
        ),
        InstructorCreate(
            instructor_id="INS-05",
            name="Prof. Kenneth Soriano",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["CSM111N", "CSM121N", "ICT121N", "CSM221N", "ICT221N", "ICT222N", "CSM323N", "ICT102E"],
            available_days=["MTH", "TF", "W", "S"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W", "S"], "07:00", "21:00"),
        ),
        InstructorCreate(
            instructor_id="INS-06",
            name="Engr. Paolo Dizon",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["CSM324N", "ICT324N", "ICT424N", "ICT321N", "ICT323N", "ICT214N", "CSM328N", "CSM321N"],
            available_days=["MTH", "TF", "W", "S"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W", "S"], "07:00", "21:00"),
        ),
        InstructorCreate(
            instructor_id="INS-07",
            name="Prof. Nadine Castillo",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["CSM122N", "CSP001E", "ICT122N", "ICT102E", "CSM123N", "ICT123N", "CSM325N", "ICT222N"],
            available_days=["MTH", "TF", "W", "S"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W", "S"], "07:00", "20:30"),
        ),
        # --- CCS Part-Time Industry Practitioners (strictly capped at 5 loads / 15 units, allow_extra_load=False) ---
        InstructorCreate(
            instructor_id="INS-08",
            name="Mr. Jerome Navarro",
            employment_type="Part-Time",
            max_regular_loads=5,
            allow_extra_load=False,
            subject_forte=["ICT121N", "CSM121N", "ICT221N", "CSM221N", "ICT222N", "ICT223N", "CSM223N"],
            available_days=["TF", "S"],
            preferred_time_windows=[
                TimeWindow(day_pattern="TF", start_time="13:00", end_time="21:00"),
                TimeWindow(day_pattern="S", start_time="07:00", end_time="18:00"),
            ],
        ),
        InstructorCreate(
            instructor_id="INS-09",
            name="Ms. Patricia Lim",
            employment_type="Part-Time",
            max_regular_loads=5,
            allow_extra_load=False,
            subject_forte=["ICT123N", "CSM123N", "ICT323N", "CSM325N", "ICT102E", "ICT122N"],
            available_days=["MTH", "S"],
            preferred_time_windows=[
                TimeWindow(day_pattern="MTH", start_time="13:00", end_time="21:00"),
                TimeWindow(day_pattern="S", start_time="07:00", end_time="19:00"),
            ],
        ),
        InstructorCreate(
            instructor_id="INS-10",
            name="Engr. Gabriel Aquino",
            employment_type="Part-Time",
            max_regular_loads=5,
            allow_extra_load=False,
            subject_forte=["ICT324N", "CSM324N", "ICT424N", "ICT321N", "CSM323N", "ICT427N", "CSM427M"],
            available_days=["W", "S"],
            preferred_time_windows=[
                TimeWindow(day_pattern="W", start_time="07:00", end_time="18:00"),
                TimeWindow(day_pattern="S", start_time="07:00", end_time="18:00"),
            ],
        ),
        # --- Mathematics & Physics Faculty ---
        InstructorCreate(
            instructor_id="INS-11",
            name="Prof. Ernesto Pascual",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["MTH100_BC", "MTH200_BC", "MTH226M", "MTH226N", "MTH326N", "MTH327N", "PHY124N"],
            available_days=["MTH", "TF", "W", "S"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W", "S"], "07:00", "20:30"),
        ),
        InstructorCreate(
            instructor_id="INS-12",
            name="Dr. Lourdes Evangelista",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["MTH100_BC", "MTH200_BC", "MTH226M", "MTH226N", "MTH326N", "MTH327N", "PHY124N"],
            available_days=["MTH", "TF", "W"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W"], "07:00", "20:00"),
        ),
        # --- GED, Humanities, Communication, Religion, Filipino & NSTP Faculty ---
        InstructorCreate(
            instructor_id="INS-13",
            name="Prof. Teresita Ramos",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["GED105", "GED106", "GED107", "GED108", "GED109", "ICT227N", "GEE101", "GEE103"],
            available_days=["MTH", "TF", "W"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W"], "07:00", "19:30"),
        ),
        InstructorCreate(
            instructor_id="INS-14",
            name="Prof. Danilo Mercado",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["FIL102N", "GED105", "GED106", "GED107", "GED108", "GEE101", "GEE102", "GEE103"],
            available_days=["MTH", "TF", "W", "S"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W", "S"], "07:00", "19:30"),
        ),
        InstructorCreate(
            instructor_id="INS-15",
            name="Prof. Rosario Tolentino",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["REL102N", "REL104N", "GED106", "GED107", "GED108", "GEE101", "GEE102", "GEE103"],
            available_days=["MTH", "TF", "W"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W"], "07:00", "19:00"),
        ),
        InstructorCreate(
            instructor_id="INS-16",
            name="Prof. Arturo Magbanua",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["NST102N", "NST102", "GED105", "GED108", "GED109", "ICT227N", "FIL102N"],
            available_days=["MTH", "TF", "W", "S"],
            preferred_time_windows=_full_windows(["MTH", "TF", "W", "S"], "07:00", "19:30"),
        ),
        InstructorCreate(
            instructor_id="INS-19",
            name="Ms. Beatriz Salazar",
            employment_type="Part-Time",
            max_regular_loads=5,
            allow_extra_load=False,
            subject_forte=["REL102N", "REL104N", "FIL102N", "GED105", "GED107", "GEE102", "GEE103"],
            available_days=["MTH", "TF"],
            preferred_time_windows=_full_windows(["MTH", "TF"], "08:00", "18:00"),
        ),
        InstructorCreate(
            instructor_id="INS-20",
            name="Mr. Victorino Ocampo",
            employment_type="Part-Time",
            max_regular_loads=5,
            allow_extra_load=False,
            subject_forte=["MTH226N", "MTH226M", "MTH326N", "PHY124N", "NST102", "NST102N"],
            available_days=["TF", "W", "S"],
            preferred_time_windows=_full_windows(["TF", "W", "S"], "08:00", "19:00"),
        ),
        # --- PE / PATHFIT Faculty ---
        InstructorCreate(
            instructor_id="INS-17",
            name="Coach Rafael Alvarez",
            employment_type="Full-Time",
            max_regular_loads=8,
            allow_extra_load=True,
            subject_forte=["PAF102", "PAF104"],
            available_days=["W", "S"],
            preferred_time_windows=_full_windows(["W", "S"], "07:00", "17:00"),
        ),
        InstructorCreate(
            instructor_id="INS-18",
            name="Coach Camille De Leon",
            employment_type="Part-Time",
            max_regular_loads=5,
            allow_extra_load=False,
            subject_forte=["PAF102", "PAF104"],
            available_days=["W", "S"],
            preferred_time_windows=_full_windows(["W", "S"], "07:00", "17:00"),
        ),
    ]
    return [i.model_dump() for i in instructors]


def build_seed_semesters() -> list[dict[str, Any]]:
    now = utc_now()
    semesters = [
        SemesterCreate(
            semester_id=DEFAULT_SEMESTER_ID,
            academic_year="2026-2027",
            semester="2nd Sem",
            status="Active",
        ),
        SemesterCreate(
            semester_id=ARCHIVED_SEMESTER_ID,
            academic_year="2025-2026",
            semester="2nd Sem",
            status="Finalized",
        ),
    ]
    docs = []
    for sem in semesters:
        d = sem.model_dump()
        d["created_at"] = now
        d["updated_at"] = now
        docs.append(d)
    return docs


def build_seed_offerings(semester_id: str = DEFAULT_SEMESTER_ID) -> list[dict[str, Any]]:
    """
    Authentic section offerings parsed directly from
    `BSCS Offerings.pdf` (35 offerings) and `BSIT Offerings.pdf` (50 offerings).
    """
    raw_specs: list[tuple[str, str, int, str, int, bool, str | None]] = [
        # (subject_code, program, year_level, section, enrollee_size, is_locked, merge_group_id)
        # ==================== BSCS 1-A ====================
        ("MTH200_BC", "BSCS", 1, "A", 32, False, None),
        ("REL102N",   "BSCS", 1, "A", 35, False, None),
        ("CSM122N",   "BSCS", 1, "A", 35, False, None),
        ("CSM123N",   "BSCS", 1, "A", 35, False, None),
        ("CSM121N",   "BSCS", 1, "A", 35, False, None),
        ("FIL102N",   "BSCS", 1, "A", 35, False, None),
        ("NST102N",   "BSCS", 1, "A", 35, True,  None),
        ("PAF102",    "BSCS", 1, "A", 35, True,  "MG-PAF102"),
        ("PHY124N",   "BSCS", 1, "A", 35, False, None),
        ("GED105",    "BSCS", 1, "A", 35, False, None),
        # ==================== BSCS 1-B ====================
        ("CSM111N",   "BSCS", 1, "B", 24, False, None),
        # ==================== BSCS 2-A ====================
        ("CSM223N",   "BSCS", 2, "A", 32, False, None),
        ("REL104N",   "BSCS", 2, "A", 32, False, None),
        ("MTH226M",   "BSCS", 2, "A", 32, False, None),
        ("GEE102",    "BSCS", 2, "A", 32, True,  None),
        ("CSP001E",   "BSCS", 2, "A", 32, False, None),
        ("GEE101",    "BSCS", 2, "A", 32, True,  None),
        ("CSM221N",   "BSCS", 2, "A", 32, False, None),
        ("PAF104",    "BSCS", 2, "A", 32, True,  "MG-PAF104"),
        ("GED109",    "BSCS", 2, "A", 18, False, "MG-TECHWRIT-2A"),
        # ==================== BSCS 2-B ====================
        ("MTH100_BC", "BSCS", 2, "B", 18, False, None),
        ("GED106",    "BSCS", 2, "B", 20, False, None),
        ("GEE103",    "BSCS", 2, "B", 20, False, None),
        # ==================== BSCS 3-A ====================
        ("CSM328N",   "BSCS", 3, "A", 30, False, None),
        ("CSM321N",   "BSCS", 3, "A", 30, False, None),
        ("MTH327N",   "BSCS", 3, "A", 30, False, None),
        ("CSM324N",   "BSCS", 3, "A", 30, False, None),
        ("MTH326N",   "BSCS", 3, "A", 30, False, None),
        ("CSM325N",   "BSCS", 3, "A", 30, False, None),
        ("CSM323N",   "BSCS", 3, "A", 30, False, None),
        # ==================== BSCS 3-B ====================
        ("CSM323N",   "BSCS", 3, "B", 22, False, None),
        # ==================== BSCS 4-A ====================
        ("GED107",    "BSCS", 4, "A", 28, False, None),
        ("GED108",    "BSCS", 4, "A", 28, False, None),
        ("CSM427M",   "BSCS", 4, "A", 28, False, None),
        # ==================== BSCS 4-B ====================
        ("CSM325N",   "BSCS", 4, "B", 18, False, None),
        # ==================== BSIT 1-A ====================
        ("REL102N",   "BSIT", 1, "A", 38, True,  None),
        ("ICT121N",   "BSIT", 1, "A", 38, False, None),
        ("ICT123N",   "BSIT", 1, "A", 38, False, None),
        ("ICT122N",   "BSIT", 1, "A", 38, False, None),
        ("FIL102N",   "BSIT", 1, "A", 38, True,  None),
        ("NST102",    "BSIT", 1, "A", 38, False, None),
        ("PAF102",    "BSIT", 1, "A", 38, True,  "MG-PAF102"),
        ("PHY124N",   "BSIT", 1, "A", 38, False, None),
        ("GED105",    "BSIT", 1, "A", 38, True,  None),
        # ==================== BSIT 1-B ====================
        ("REL102N",   "BSIT", 1, "B", 36, False, None),
        ("ICT121N",   "BSIT", 1, "B", 36, False, None),
        ("ICT123N",   "BSIT", 1, "B", 36, False, None),
        ("ICT122N",   "BSIT", 1, "B", 36, False, None),
        ("FIL102N",   "BSIT", 1, "B", 36, False, None),
        ("NST102",    "BSIT", 1, "B", 36, False, None),
        ("PAF102",    "BSIT", 1, "B", 36, True,  "MG-PAF102"),
        ("PHY124N",   "BSIT", 1, "B", 36, False, None),
        ("GED105",    "BSIT", 1, "B", 36, False, None),
        # ==================== BSIT 2-A ====================
        ("ICT223N",   "BSIT", 2, "A", 35, False, None),
        ("REL104N",   "BSIT", 2, "A", 35, False, None),
        ("MTH226N",   "BSIT", 2, "A", 35, False, None),
        ("GEE102",    "BSIT", 2, "A", 35, False, None),
        ("GEE101",    "BSIT", 2, "A", 35, False, None),
        ("ICT221N",   "BSIT", 2, "A", 35, False, None),
        ("PAF104",    "BSIT", 2, "A", 35, True,  "MG-PAF104"),
        ("ICT227N",   "BSIT", 2, "A", 20, False, "MG-TECHWRIT-2A"),
        ("ICT222N",   "BSIT", 2, "A", 35, False, None),
        # ==================== BSIT 2-B ====================
        ("MTH100_BC", "BSIT", 2, "B", 16, False, None),
        ("ICT214N",   "BSIT", 2, "B", 22, False, None),
        # ==================== BSIT 3-A ====================
        ("ICT324N",   "BSIT", 3, "A", 34, False, None),
        ("GEE103",    "BSIT", 3, "A", 34, False, None),
        ("ICT323N",   "BSIT", 3, "A", 34, False, None),
        ("ICT102E",   "BSIT", 3, "A", 34, False, None),
        ("ICT321N",   "BSIT", 3, "A", 34, False, None),
        ("MTH326N",   "BSIT", 3, "A", 34, False, None),
        ("GED108",    "BSIT", 3, "A", 34, False, None),
        # ==================== BSIT 3-B ====================
        ("ICT324N",   "BSIT", 3, "B", 32, False, None),
        ("MTH226N",   "BSIT", 3, "B", 32, False, None),
        ("GEE103",    "BSIT", 3, "B", 32, False, None),
        ("ICT323N",   "BSIT", 3, "B", 32, False, None),
        ("ICT102E",   "BSIT", 3, "B", 32, False, None),
        ("ICT321N",   "BSIT", 3, "B", 32, False, None),
        ("MTH326N",   "BSIT", 3, "B", 32, False, None),
        ("GED108",    "BSIT", 3, "B", 32, False, None),
        # ==================== BSIT 3-C ====================
        ("MTH226N",   "BSIT", 3, "C", 24, False, None),
        # ==================== BSIT 4-A ====================
        ("GED107",    "BSIT", 4, "A", 30, False, None),
        ("ICT427N",   "BSIT", 4, "A", 30, False, None),
        ("ICT424N",   "BSIT", 4, "A", 30, False, None),
        # ==================== BSIT 4-B ====================
        ("ICT424N",   "BSIT", 4, "B", 24, False, None),
        ("GEE103",    "BSIT", 4, "B", 24, False, None),
    ]

    offerings: list[dict[str, Any]] = []
    for idx, (subj, prog, yl, sec, size, locked, mg) in enumerate(raw_specs, start=1):
        offering = SectionOfferingCreate(
            offering_id=f"OFF-{semester_id}-{prog}{yl}{sec}-{subj}-{idx:02d}",
            semester_id=semester_id,
            subject_code=subj,
            program=prog,  # type: ignore[arg-type]
            year_level=yl,
            section=sec,  # type: ignore[arg-type]
            enrollee_size=size,
            is_locked=locked,
            merge_group_id=mg,
        )
        offerings.append(offering.model_dump())
    return offerings


def build_seed_initial_blocks(
    offerings: list[dict[str, Any]],
    semester_id: str = DEFAULT_SEMESTER_ID,
) -> list[dict[str, Any]]:
    """
    Build conflict-free pre-locked institutional blocks (PATHFIT, GED, NSTP)
    plus the canonical Low-Enrollment Merge block (`GED109` + `ICT227N` in `M-B401`, TF 09:00-10:30 AM).
    """
    by_key: dict[tuple[str, str], dict[str, Any]] = {
        (o["section_code"], o["subject_code"]): o for o in offerings
    }

    paf102_offs = [
        by_key[("BSCS 1-A", "PAF102")],
        by_key[("BSIT 1-A", "PAF102")],
        by_key[("BSIT 1-B", "PAF102")],
    ]
    paf104_offs = [
        by_key[("BSCS 2-A", "PAF104")],
        by_key[("BSIT 2-A", "PAF104")],
    ]
    techwrit_offs = [
        by_key[("BSCS 2-A", "GED109")],
        by_key[("BSIT 2-A", "ICT227N")],
    ]

    nst_cs1a = by_key[("BSCS 1-A", "NST102N")]
    fil_it1a = by_key[("BSIT 1-A", "FIL102N")]
    rel_it1a = by_key[("BSIT 1-A", "REL102N")]
    ged105_it1a = by_key[("BSIT 1-A", "GED105")]
    gee101_cs2a = by_key[("BSCS 2-A", "GEE101")]
    gee102_cs2a = by_key[("BSCS 2-A", "GEE102")]

    blocks = [
        # 1. Shared PATHFIT 2 (W 08:00 AM - 10:00 AM, slots 2..6) in M-GYM
        ScheduleBlockBase(
            block_id=f"BLK-{semester_id}-LOCK-PAF102",
            semester_id=semester_id,
            offering_ids=[o["offering_id"] for o in paf102_offs],
            subject_codes=["PAF102"],
            section_codes=[o["section_code"] for o in paf102_offs],
            combined_enrollee_size=sum(o["enrollee_size"] for o in paf102_offs),
            instructor_id="INS-17",
            room_code="M-GYM",
            day_pattern="W",
            start_slot=2,
            end_slot=6,
            is_locked=True,
            is_merged=True,
            merge_reason="PATHFIT_SHARED",
            source="LOCKED",
        ),
        # 2. Shared PATHFIT 4 (S 10:00 AM - 12:00 PM, slots 6..10) in M-GYM
        ScheduleBlockBase(
            block_id=f"BLK-{semester_id}-LOCK-PAF104",
            semester_id=semester_id,
            offering_ids=[o["offering_id"] for o in paf104_offs],
            subject_codes=["PAF104"],
            section_codes=[o["section_code"] for o in paf104_offs],
            combined_enrollee_size=sum(o["enrollee_size"] for o in paf104_offs),
            instructor_id="INS-17",
            room_code="M-GYM",
            day_pattern="S",
            start_slot=6,
            end_slot=10,
            is_locked=True,
            is_merged=True,
            merge_reason="PATHFIT_SHARED",
            source="LOCKED",
        ),
        # 3. Low-Enrollment Merge: GED109 (BSCS 2-A) + ICT227N (BSIT 2-A) in M-B401, TF 09:00 AM - 10:30 AM (slots 4..7)
        ScheduleBlockBase(
            block_id=f"BLK-{semester_id}-MRG-TECHWRIT",
            semester_id=semester_id,
            offering_ids=[o["offering_id"] for o in techwrit_offs],
            subject_codes=["GED109", "ICT227N"],
            section_codes=[o["section_code"] for o in techwrit_offs],
            combined_enrollee_size=sum(o["enrollee_size"] for o in techwrit_offs),
            instructor_id="INS-13",
            room_code="M-B401",
            day_pattern="TF",
            start_slot=4,
            end_slot=7,
            is_locked=False,
            is_merged=True,
            merge_reason="LOW_ENROLLMENT_MERGE",
            source="AI_GENERATED",
        ),
        # 4. Locked NST102N (BSCS 1-A, W 01:00 PM - 04:00 PM, slots 12..18, M-B101)
        ScheduleBlockBase(
            block_id=f"BLK-{semester_id}-LOCK-NST102N-CS1A",
            semester_id=semester_id,
            offering_ids=[nst_cs1a["offering_id"]],
            subject_codes=["NST102N"],
            section_codes=["BSCS 1-A"],
            combined_enrollee_size=nst_cs1a["enrollee_size"],
            instructor_id="INS-16",
            room_code="M-B101",
            day_pattern="W",
            start_slot=12,
            end_slot=18,
            is_locked=True,
            is_merged=False,
            merge_reason=None,
            source="LOCKED",
        ),
        # 5. Locked FIL102N (BSIT 1-A, TF 09:00 AM - 10:30 AM, slots 4..7, M-B101)
        ScheduleBlockBase(
            block_id=f"BLK-{semester_id}-LOCK-FIL102N-IT1A",
            semester_id=semester_id,
            offering_ids=[fil_it1a["offering_id"]],
            subject_codes=["FIL102N"],
            section_codes=["BSIT 1-A"],
            combined_enrollee_size=fil_it1a["enrollee_size"],
            instructor_id="INS-14",
            room_code="M-B101",
            day_pattern="TF",
            start_slot=4,
            end_slot=7,
            is_locked=True,
            is_merged=False,
            merge_reason=None,
            source="LOCKED",
        ),
        # 6. Locked REL102N (BSIT 1-A, TF 10:30 AM - 12:00 PM, slots 7..10, M-B103)
        ScheduleBlockBase(
            block_id=f"BLK-{semester_id}-LOCK-REL102N-IT1A",
            semester_id=semester_id,
            offering_ids=[rel_it1a["offering_id"]],
            subject_codes=["REL102N"],
            section_codes=["BSIT 1-A"],
            combined_enrollee_size=rel_it1a["enrollee_size"],
            instructor_id="INS-15",
            room_code="M-B103",
            day_pattern="TF",
            start_slot=7,
            end_slot=10,
            is_locked=True,
            is_merged=False,
            merge_reason=None,
            source="LOCKED",
        ),
        # 7. Locked GED105 (BSIT 1-A, MTH 02:30 PM - 04:00 PM, slots 15..18, M-B101)
        ScheduleBlockBase(
            block_id=f"BLK-{semester_id}-LOCK-GED105-IT1A",
            semester_id=semester_id,
            offering_ids=[ged105_it1a["offering_id"]],
            subject_codes=["GED105"],
            section_codes=["BSIT 1-A"],
            combined_enrollee_size=ged105_it1a["enrollee_size"],
            instructor_id="INS-13",
            room_code="M-B101",
            day_pattern="MTH",
            start_slot=15,
            end_slot=18,
            is_locked=True,
            is_merged=False,
            merge_reason=None,
            source="LOCKED",
        ),
        # 8. Locked GEE102 (BSCS 2-A, MTH 09:00 AM - 10:30 AM, slots 4..7, M-B103)
        ScheduleBlockBase(
            block_id=f"BLK-{semester_id}-LOCK-GEE102-CS2A",
            semester_id=semester_id,
            offering_ids=[gee102_cs2a["offering_id"]],
            subject_codes=["GEE102"],
            section_codes=["BSCS 2-A"],
            combined_enrollee_size=gee102_cs2a["enrollee_size"],
            instructor_id="INS-15",
            room_code="M-B103",
            day_pattern="MTH",
            start_slot=4,
            end_slot=7,
            is_locked=True,
            is_merged=False,
            merge_reason=None,
            source="LOCKED",
        ),
        # 9. Locked GEE101 (BSCS 2-A, MTH 10:30 AM - 12:00 PM, slots 7..10, M-B101)
        ScheduleBlockBase(
            block_id=f"BLK-{semester_id}-LOCK-GEE101-CS2A",
            semester_id=semester_id,
            offering_ids=[gee101_cs2a["offering_id"]],
            subject_codes=["GEE101"],
            section_codes=["BSCS 2-A"],
            combined_enrollee_size=gee101_cs2a["enrollee_size"],
            instructor_id="INS-14",
            room_code="M-B101",
            day_pattern="MTH",
            start_slot=7,
            end_slot=10,
            is_locked=True,
            is_merged=False,
            merge_reason=None,
            source="LOCKED",
        ),
    ]
    return [b.model_dump() for b in blocks]


async def seed_database(db: AsyncIOMotorDatabase, force: bool = False) -> dict[str, int]:
    """
    Idempotently seed MongoDB collections from BSCS & BSIT Offerings data.
    If `force=True`, clears existing documents before re-seeding.
    """
    if force:
        for coll in (
            "instructors",
            "subjects",
            "rooms",
            "semesters",
            "section_offerings",
            "schedule_blocks",
        ):
            await db[coll].delete_many({})

    counts: dict[str, int] = {}

    if await db["rooms"].count_documents({}) == 0:
        rooms = build_seed_rooms()
        await db["rooms"].insert_many(rooms)
        counts["rooms"] = len(rooms)
    else:
        counts["rooms"] = await db["rooms"].count_documents({})

    if await db["subjects"].count_documents({}) == 0:
        subjects = build_seed_subjects()
        await db["subjects"].insert_many(subjects)
        counts["subjects"] = len(subjects)
    else:
        counts["subjects"] = await db["subjects"].count_documents({})

    if await db["instructors"].count_documents({}) == 0:
        instructors = build_seed_instructors()
        await db["instructors"].insert_many(instructors)
        counts["instructors"] = len(instructors)
    else:
        counts["instructors"] = await db["instructors"].count_documents({})

    if await db["semesters"].count_documents({}) == 0:
        semesters = build_seed_semesters()
        await db["semesters"].insert_many(semesters)
        counts["semesters"] = len(semesters)
    else:
        counts["semesters"] = await db["semesters"].count_documents({})

    if await db["section_offerings"].count_documents({"semester_id": DEFAULT_SEMESTER_ID}) == 0:
        offerings = build_seed_offerings(DEFAULT_SEMESTER_ID)
        await db["section_offerings"].insert_many(offerings)
        counts["section_offerings"] = len(offerings)
    else:
        offerings = await db["section_offerings"].find(
            {"semester_id": DEFAULT_SEMESTER_ID}
        ).to_list(length=None)
        counts["section_offerings"] = len(offerings)

    if await db["schedule_blocks"].count_documents({"semester_id": DEFAULT_SEMESTER_ID}) == 0:
        initial_blocks = build_seed_initial_blocks(offerings, DEFAULT_SEMESTER_ID)
        await db["schedule_blocks"].insert_many(initial_blocks)
        counts["schedule_blocks"] = len(initial_blocks)
    else:
        counts["schedule_blocks"] = await db["schedule_blocks"].count_documents(
            {"semester_id": DEFAULT_SEMESTER_ID}
        )

    return counts


async def _cli_main() -> None:
    db = await db_manager.connect()
    try:
        summary = await seed_database(db, force=False)
        print("AI-CES v1 seed complete:", summary)
    finally:
        await db_manager.disconnect()


if __name__ == "__main__":
    asyncio.run(_cli_main())
