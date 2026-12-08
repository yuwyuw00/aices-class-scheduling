"""
AI-CES v1 — Formatted Multi-Sheet Excel (.xlsx) Class Schedule Matrix Exporter.

Generates a visually organized, compacted, print-ready Excel workbook using openpyxl:
- Separate sheet per day pattern (`M-TH`, `T-F`, `Wednesday`, `Saturday`) or a single
  filtered sheet when `day_pattern != "ALL"`.
- Vertically merged schedule blocks with compact 4-line cards (no repeated text).
- Soft pastel visual states for Standard CCS (blue), Locked/GED (amber), Merged (indigo),
  and any overlapping conflict (rose).
- Frozen header + time column (`B5`) and landscape fit-to-1-page-wide print setup.
"""

from __future__ import annotations

import io
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from .models import (
    BASE_MINUTES,
    LUNCH_END_SLOT,
    LUNCH_START_SLOT,
    MAX_SLOT,
    MIN_SLOT,
    SLOT_MINUTES,
    VALID_DAY_PATTERNS,
    infer_subject_area,
    overlaps_lunch,
    slot_to_compact_time_str,
)

SHEET_SPECS: dict[str, tuple[str, str]] = {
    "MTH": ("M-TH", "Monday / Thursday (M-TH)"),
    "TF": ("T-F", "Tuesday / Friday (T-F)"),
    "W": ("Wednesday", "Wednesday (W)"),
    "S": ("Saturday", "Saturday (S)"),
}

SEMESTER_FULL_NAMES: dict[str, str] = {
    "1st Sem": "First Semester",
    "2nd Sem": "Second Semester",
    "Summer": "Summer",
}

ROOM_TYPE_ORDER: dict[str, int] = {
    "Lecture": 0,
    "Laboratory": 1,
    "Gymnasium": 2,
    "Special": 3,
}

# --- Color Palette & Reusable Styles ---
_NAVY_FILL = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
_SUBTITLE_FILL = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")
_LEGEND_FILL = PatternFill(start_color="FFFFFF", end_color="FFFFFF", fill_type="solid")
_HEADER_FILL = PatternFill(start_color="334155", end_color="334155", fill_type="solid")
_TIME_COL_FILL = PatternFill(start_color="F8FAFC", end_color="F8FAFC", fill_type="solid")
_EMPTY_FILL = PatternFill(start_color="FFFFFF", end_color="FFFFFF", fill_type="solid")

# Block state fills
_CCS_FILL = PatternFill(start_color="EFF6FF", end_color="EFF6FF", fill_type="solid")
_LOCKED_GED_FILL = PatternFill(start_color="FFFBEB", end_color="FFFBEB", fill_type="solid")
_MERGED_FILL = PatternFill(start_color="EEF2FF", end_color="EEF2FF", fill_type="solid")
_CONFLICT_FILL = PatternFill(start_color="FFF1F2", end_color="FFF1F2", fill_type="solid")
_LUNCH_FILL = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")

# Borders
_GRID_SIDE = Side(border_style="thin", color="E2E8F0")
_HEADER_SIDE = Side(border_style="thin", color="475569")
_CCS_SIDE = Side(border_style="thin", color="94A3B8")
_LOCKED_GED_SIDE = Side(border_style="thin", color="F59E0B")
_MERGED_SIDE = Side(border_style="thin", color="818CF8")
_CONFLICT_SIDE = Side(border_style="medium", color="F43F5E")
_LUNCH_SIDE = Side(border_style="thin", color="CBD5E1")

_EMPTY_BORDER = Border(left=_GRID_SIDE, right=_GRID_SIDE, top=_GRID_SIDE, bottom=_GRID_SIDE)
_HEADER_BORDER = Border(left=_HEADER_SIDE, right=_HEADER_SIDE, top=_HEADER_SIDE, bottom=_HEADER_SIDE)
_TIME_BORDER = Border(left=_GRID_SIDE, right=_CCS_SIDE, top=_GRID_SIDE, bottom=_GRID_SIDE)
_CCS_BORDER = Border(left=_CCS_SIDE, right=_CCS_SIDE, top=_CCS_SIDE, bottom=_CCS_SIDE)
_LOCKED_GED_BORDER = Border(
    left=_LOCKED_GED_SIDE, right=_LOCKED_GED_SIDE, top=_LOCKED_GED_SIDE, bottom=_LOCKED_GED_SIDE
)
_MERGED_BORDER = Border(
    left=_MERGED_SIDE, right=_MERGED_SIDE, top=_MERGED_SIDE, bottom=_MERGED_SIDE
)
_CONFLICT_BORDER = Border(
    left=_CONFLICT_SIDE, right=_CONFLICT_SIDE, top=_CONFLICT_SIDE, bottom=_CONFLICT_SIDE
)
_LUNCH_BORDER = Border(
    left=_LUNCH_SIDE, right=_LUNCH_SIDE, top=_LUNCH_SIDE, bottom=_LUNCH_SIDE
)

# Fonts
_TITLE_FONT = Font(name="Calibri", size=13, bold=True, color="FFFFFF")
_SUBTITLE_FONT = Font(name="Calibri", size=10, bold=True, color="334155")
_LEGEND_FONT = Font(name="Calibri", size=8.5, italic=True, color="64748B")
_HEADER_FONT = Font(name="Calibri", size=9.5, bold=True, color="FFFFFF")
_TIME_FONT = Font(name="Calibri", size=9, bold=True, color="334155")
_CCS_FONT = Font(name="Calibri", size=9, color="0F172A")
_LOCKED_GED_FONT = Font(name="Calibri", size=9, color="78350F")
_MERGED_FONT = Font(name="Calibri", size=9, color="1E1B4B")
_CONFLICT_FONT = Font(name="Calibri", size=9, bold=True, color="9F1239")
_LUNCH_FONT = Font(name="Calibri", size=9.5, bold=True, color="64748B")

# Alignments
_CENTER_WRAP = Alignment(horizontal="center", vertical="center", wrap_text=True)
_TIME_ALIGN = Alignment(horizontal="center", vertical="center")


def _format_slot_label(slot: int) -> str:
    """Compact time row label: '7:00 AM', '7:30 AM', ..., '8:30 PM'."""
    total_mins = BASE_MINUTES + slot * SLOT_MINUTES
    hour24, minute = divmod(total_mins, 60)
    meridiem = "AM" if hour24 < 12 else "PM"
    hour12 = hour24 % 12 or 12
    return f"{hour12}:{minute:02d} {meridiem}"


def _format_semester_label(semester_doc: dict[str, Any]) -> str:
    term_raw = str(semester_doc.get("semester") or "")
    term_full = SEMESTER_FULL_NAMES.get(term_raw, term_raw or "Semester")
    ay = str(semester_doc.get("academic_year") or "")
    return f"{term_full} SY {ay}".strip()


def _sort_rooms_for_sheet(
    sheet_blocks: list[dict[str, Any]],
    rooms: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Include only rooms with at least one scheduled class on this sheet, sorted cleanly:
    Lecture -> Laboratory -> Gymnasium -> Special, then room_code ascending.
    Falls back to all active rooms if the sheet has no scheduled blocks yet.
    """
    rooms_by_code: dict[str, dict[str, Any]] = {
        str(r["room_code"]).upper(): r for r in rooms
    }
    used_codes = {str(b["room_code"]).upper() for b in sheet_blocks}

    if used_codes:
        candidates: list[dict[str, Any]] = []
        for code in used_codes:
            if code in rooms_by_code:
                candidates.append(rooms_by_code[code])
            else:
                candidates.append({"room_code": code, "room_type": "Special", "student_capacity": 40})
    else:
        candidates = list(rooms_by_code.values())

    candidates.sort(
        key=lambda r: (
            ROOM_TYPE_ORDER.get(str(r.get("room_type") or ""), 4),
            str(r["room_code"]).upper(),
        )
    )
    return candidates


def _resolve_block_style(
    block: dict[str, Any],
    subj_by_code: dict[str, dict[str, Any]],
) -> tuple[PatternFill, Border, Font]:
    if block.get("is_merged"):
        return _MERGED_FILL, _MERGED_BORDER, _MERGED_FONT

    if block.get("is_locked"):
        return _LOCKED_GED_FILL, _LOCKED_GED_BORDER, _LOCKED_GED_FONT

    subj_codes = [str(c).upper() for c in (block.get("subject_codes") or [])]
    if subj_codes:
        primary_code = subj_codes[0]
        subj_doc = subj_by_code.get(primary_code, {})
        area = subj_doc.get("subject_area") or infer_subject_area(
            primary_code, str(subj_doc.get("subject_name") or "")
        )
        if area != "College of Computer Studies":
            return _LOCKED_GED_FILL, _LOCKED_GED_BORDER, _LOCKED_GED_FONT

    return _CCS_FILL, _CCS_BORDER, _CCS_FONT


def _format_block_card(
    block: dict[str, Any],
    ins_by_id: dict[str, dict[str, Any]],
) -> str:
    subj_str = " / ".join(str(c) for c in (block.get("subject_codes") or []))
    tags: list[str] = []
    if block.get("is_locked"):
        tags.append("LOCKED")
    if block.get("is_merged"):
        tags.append("MERGED")
    line1 = f"{subj_str} [{' · '.join(tags)}]" if tags else subj_str

    line2 = ", ".join(str(s) for s in (block.get("section_codes") or []))
    ins_id = str(block.get("instructor_id") or "")
    line3 = str(ins_by_id.get(ins_id, {}).get("name") or ins_id)
    line4 = f"{slot_to_compact_time_str(int(block['start_slot']))}-{slot_to_compact_time_str(int(block['end_slot']))}"

    return f"{line1}\n{line2}\n{line3}\n{line4}"


def build_schedule_matrix_xlsx(
    semester_doc: dict[str, Any],
    blocks: list[dict[str, Any]],
    rooms: list[dict[str, Any]],
    instructors: list[dict[str, Any]],
    subjects: list[dict[str, Any]],
    day_pattern: str = "ALL",
) -> bytes:
    """
    Build a formatted, multi-sheet Excel (.xlsx) Class Schedule Matrix workbook.

    Args:
        semester_doc: Semester metadata document (`academic_year`, `semester`, `semester_id`).
        blocks: Schedule blocks belonging to the semester.
        rooms: Master room documents.
        instructors: Master instructor documents.
        subjects: Master subject documents.
        day_pattern: `"ALL"` for all 4 day sheets (`M-TH`, `T-F`, `Wednesday`, `Saturday`),
                     or a single day pattern (`"MTH"`, `"TF"`, `"W"`, `"S"`).

    Returns:
        Raw `.xlsx` binary bytes ready for HTTP download.
    """
    day_filter = (day_pattern or "ALL").strip().upper()
    if day_filter == "ALL":
        patterns_to_render = list(VALID_DAY_PATTERNS)
    elif day_filter in SHEET_SPECS:
        patterns_to_render = [day_filter]
    else:
        raise ValueError(
            f"Invalid day_pattern '{day_pattern}'. Expected ALL, MTH, TF, W, or S."
        )

    ins_by_id = {str(i["instructor_id"]): i for i in instructors}
    subj_by_code = {str(s["subject_code"]).upper(): s for s in subjects}
    sem_label = _format_semester_label(semester_doc)

    wb = Workbook()
    # Remove default sheet created by openpyxl
    default_sheet = wb.active
    if default_sheet is not None:
        wb.remove(default_sheet)

    for dp in patterns_to_render:
        sheet_title, day_label = SHEET_SPECS[dp]
        ws = wb.create_sheet(title=sheet_title)
        ws.views.sheetView[0].showGridLines = True

        sheet_blocks = [
            b for b in blocks if str(b.get("day_pattern") or "").upper() == dp
        ]
        sheet_rooms = _sort_rooms_for_sheet(sheet_blocks, rooms)
        total_cols = max(2, 1 + len(sheet_rooms))
        last_col_letter = get_column_letter(total_cols)

        # --- Rows 1-3: Header Banner ---
        ws.merge_cells(f"A1:{last_col_letter}1")
        title_cell = ws["A1"]
        title_cell.value = "COLUMBAN COLLEGE — CLASS SCHEDULE MATRIX"
        title_cell.font = _TITLE_FONT
        title_cell.fill = _NAVY_FILL
        title_cell.alignment = _CENTER_WRAP
        ws.row_dimensions[1].height = 28

        ws.merge_cells(f"A2:{last_col_letter}2")
        sub_cell = ws["A2"]
        sub_cell.value = f"{sem_label} • {day_label}"
        sub_cell.font = _SUBTITLE_FONT
        sub_cell.fill = _SUBTITLE_FILL
        sub_cell.alignment = _CENTER_WRAP
        ws.row_dimensions[2].height = 20

        ws.merge_cells(f"A3:{last_col_letter}3")
        legend_cell = ws["A3"]
        legend_cell.value = (
            f"Scheduled Blocks: {len(sheet_blocks)}   •   "
            "Blue: Standard CCS   •   Amber: Locked / General Education   •   Indigo: Merged Sections"
        )
        legend_cell.font = _LEGEND_FONT
        legend_cell.fill = _LEGEND_FILL
        legend_cell.alignment = _CENTER_WRAP
        ws.row_dimensions[3].height = 17

        # --- Row 4: Column Headers ---
        ws.row_dimensions[4].height = 28
        ws.column_dimensions["A"].width = 15
        time_hdr = ws.cell(row=4, column=1, value="Time")
        time_hdr.font = _HEADER_FONT
        time_hdr.fill = _HEADER_FILL
        time_hdr.alignment = _CENTER_WRAP
        time_hdr.border = _HEADER_BORDER

        room_col_by_code: dict[str, int] = {}
        for idx, room in enumerate(sheet_rooms, start=2):
            code = str(room["room_code"]).upper()
            rtype = str(room.get("room_type") or "")
            room_col_by_code[code] = idx
            col_letter = get_column_letter(idx)
            ws.column_dimensions[col_letter].width = 24
            hdr_cell = ws.cell(
                row=4,
                column=idx,
                value=f"{code}\n{rtype}" if rtype else code,
            )
            hdr_cell.font = _HEADER_FONT
            hdr_cell.fill = _HEADER_FILL
            hdr_cell.alignment = _CENTER_WRAP
            hdr_cell.border = _HEADER_BORDER

        # --- Rows 5..32: 30-Minute Time Grid (07:00 AM - 09:00 PM) ---
        grid_start_row = 5
        for slot in range(MIN_SLOT, MAX_SLOT):
            row_num = grid_start_row + slot
            ws.row_dimensions[row_num].height = 23

            t_cell = ws.cell(row=row_num, column=1, value=_format_slot_label(slot))
            t_cell.font = _TIME_FONT
            t_cell.fill = _TIME_COL_FILL
            t_cell.alignment = _TIME_ALIGN
            t_cell.border = _TIME_BORDER

            for col_idx in range(2, 2 + len(sheet_rooms)):
                empty_cell = ws.cell(row=row_num, column=col_idx, value=None)
                empty_cell.fill = _EMPTY_FILL
                empty_cell.border = _EMPTY_BORDER
                empty_cell.alignment = _CENTER_WRAP

        # --- Populate & Vertically Merge Scheduled Blocks ---
        blocks_by_room: dict[str, list[dict[str, Any]]] = {}
        for blk in sheet_blocks:
            rc = str(blk["room_code"]).upper()
            blocks_by_room.setdefault(rc, []).append(blk)

        lunch_occupied_cols: set[int] = set()

        for rc, room_blocks in blocks_by_room.items():
            col_idx = room_col_by_code.get(rc)
            if col_idx is None:
                continue
            room_blocks.sort(
                key=lambda b: (int(b["start_slot"]), int(b["end_slot"]), str(b.get("block_id", "")))
            )

            # Map slot -> anchor_row of already placed block to safely handle any overlapping conflicts
            slot_anchor_row: dict[int, int] = {}

            for blk in room_blocks:
                start_slot = max(MIN_SLOT, int(blk["start_slot"]))
                end_slot = min(MAX_SLOT, int(blk["end_slot"]))
                if end_slot <= start_slot:
                    continue

                if overlaps_lunch(start_slot, end_slot):
                    lunch_occupied_cols.add(col_idx)

                start_row = grid_start_row + start_slot
                end_row = grid_start_row + end_slot - 1
                card_text = _format_block_card(blk, ins_by_id)

                overlapping_anchors = {
                    slot_anchor_row[s] for s in range(start_slot, end_slot) if s in slot_anchor_row
                }

                if not overlapping_anchors:
                    fill, border, font = _resolve_block_style(blk, subj_by_code)
                    if end_row > start_row:
                        ws.merge_cells(
                            start_row=start_row,
                            start_column=col_idx,
                            end_row=end_row,
                            end_column=col_idx,
                        )
                    anchor = ws.cell(row=start_row, column=col_idx, value=card_text)
                    anchor.font = font
                    anchor.alignment = _CENTER_WRAP
                    for r in range(start_row, end_row + 1):
                        c = ws.cell(row=r, column=col_idx)
                        c.fill = fill
                        c.border = border
                    for s in range(start_slot, end_slot):
                        slot_anchor_row[s] = start_row
                else:
                    # Graceful fallback if an unresolved room conflict exists: append onto first colliding cell
                    target_row = min(overlapping_anchors)
                    existing_cell = ws.cell(row=target_row, column=col_idx)
                    prev_text = str(existing_cell.value or "")
                    existing_cell.value = f"{prev_text}\n[CONFLICT]\n{card_text}".strip()
                    existing_cell.font = _CONFLICT_FONT
                    existing_cell.fill = _CONFLICT_FILL
                    existing_cell.border = _CONFLICT_BORDER
                    existing_cell.alignment = _CENTER_WRAP

        # --- Fixed Lunch Break Band (Rows 15-16: 12:00 PM - 1:00 PM) ---
        lunch_start_row = grid_start_row + LUNCH_START_SLOT
        lunch_end_row = grid_start_row + LUNCH_END_SLOT - 1
        for r in range(lunch_start_row, lunch_end_row + 1):
            t_cell = ws.cell(row=r, column=1)
            t_cell.fill = _LUNCH_FILL
            t_cell.font = _LUNCH_FONT

        if sheet_rooms:
            # Merge contiguous room columns that have no conflicting block overlapping lunch
            seg_start: int | None = None
            last_room_col = 1 + len(sheet_rooms)
            for col_idx in range(2, last_room_col + 2):
                is_free = col_idx <= last_room_col and col_idx not in lunch_occupied_cols
                if is_free and seg_start is None:
                    seg_start = col_idx
                elif not is_free and seg_start is not None:
                    seg_end = col_idx - 1
                    ws.merge_cells(
                        start_row=lunch_start_row,
                        start_column=seg_start,
                        end_row=lunch_end_row,
                        end_column=seg_end,
                    )
                    anchor = ws.cell(
                        row=lunch_start_row,
                        column=seg_start,
                        value="LUNCH BREAK (12:00 PM – 1:00 PM)",
                    )
                    anchor.font = _LUNCH_FONT
                    anchor.alignment = _CENTER_WRAP
                    for r in range(lunch_start_row, lunch_end_row + 1):
                        for c in range(seg_start, seg_end + 1):
                            cell = ws.cell(row=r, column=c)
                            cell.fill = _LUNCH_FILL
                            cell.border = _LUNCH_BORDER
                    seg_start = None

        # --- Freeze Header + Time Column & Landscape Print Setup ---
        ws.freeze_panes = "B5"
        ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
        ws.page_setup.paperSize = ws.PAPERSIZE_LETTER
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.page_setup.fitToWidth = 1
        ws.page_setup.fitToHeight = 0
        ws.print_title_rows = "1:4"
        ws.print_title_cols = "A:A"

    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()
