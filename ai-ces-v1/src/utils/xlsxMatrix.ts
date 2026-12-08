/**
 * AI-CES v1 — Client-Side Fallback Multi-Sheet Excel (.xlsx) Matrix Generator.
 *
 * Mirrors `backend/excel_export.py` when the FastAPI backend is offline in
 * standalone browser preview mode: produces a valid OOXML `.xlsx` archive with
 * separate day tabs (`M-TH`, `T-F`, `Wednesday`, `Saturday`), dark navy banner,
 * frozen panes (`B5`), vertically merged class blocks, pastel state fills,
 * subtle borders, and landscape fit-to-1-page-wide print setup.
 */

import {
  inferSubjectArea,
  type Instructor,
  type Room,
  type ScheduleBlock,
  type Semester,
  type Subject,
} from '../types/aices';
import {
  DAY_PATTERNS,
  LUNCH_END_SLOT,
  LUNCH_START_SLOT,
  MAX_SLOT,
  MIN_SLOT,
  overlapsLunch,
} from './slots';

const SHEET_SPECS: Record<string, { title: string; label: string }> = {
  MTH: { title: 'M-TH', label: 'Monday / Thursday (M-TH)' },
  TF: { title: 'T-F', label: 'Tuesday / Friday (T-F)' },
  W: { title: 'Wednesday', label: 'Wednesday (W)' },
  S: { title: 'Saturday', label: 'Saturday (S)' },
};

const SEMESTER_FULL: Record<string, string> = {
  '1st Sem': 'First Semester',
  '2nd Sem': 'Second Semester',
  Summer: 'Summer',
};

const ROOM_TYPE_ORDER: Record<string, number> = {
  Lecture: 0,
  Laboratory: 1,
  Gymnasium: 2,
  Special: 3,
};

// Style indices matching stylesXml() below
const STYLE_EMPTY = 1;
const STYLE_TITLE = 2;
const STYLE_SUBTITLE = 3;
const STYLE_LEGEND = 4;
const STYLE_HEADER = 5;
const STYLE_TIME = 6;
const STYLE_CCS = 7;
const STYLE_LOCKED_GED = 8;
const STYLE_MERGED = 9;
const STYLE_CONFLICT = 10;
const STYLE_LUNCH = 11;

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(colIndex1Based: number): string {
  let n = colIndex1Based;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function formatSlotLabel(slot: number): string {
  const totalMins = 7 * 60 + slot * 30;
  const h24 = Math.floor(totalMins / 60);
  const min = totalMins % 60;
  const ampm = h24 < 12 ? 'AM' : 'PM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(min).padStart(2, '0')} ${ampm}`;
}

function formatCompactTime(slot: number): string {
  const totalMins = 7 * 60 + slot * 30;
  const h24 = Math.floor(totalMins / 60);
  const min = totalMins % 60;
  const ampm = h24 < 12 ? 'AM' : 'PM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(min).padStart(2, '0')}${ampm}`;
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="10">
    <font><sz val="9"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="13"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF334155"/><name val="Calibri"/></font>
    <font><i/><sz val="8.5"/><color rgb="FF64748B"/><name val="Calibri"/></font>
    <font><b/><sz val="9.5"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="9"/><color rgb="FF334155"/><name val="Calibri"/></font>
    <font><sz val="9"/><color rgb="FF78350F"/><name val="Calibri"/></font>
    <font><sz val="9"/><color rgb="FF1E1B4B"/><name val="Calibri"/></font>
    <font><b/><sz val="9"/><color rgb="FF9F1239"/><name val="Calibri"/></font>
    <font><b/><sz val="9.5"/><color rgb="FF64748B"/><name val="Calibri"/></font>
  </fonts>
  <fills count="11">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF334155"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFBEB"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEEF2FF"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFF1F2"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="9">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFE2E8F0"/></left>
      <right style="thin"><color rgb="FFE2E8F0"/></right>
      <top style="thin"><color rgb="FFE2E8F0"/></top>
      <bottom style="thin"><color rgb="FFE2E8F0"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FF475569"/></left>
      <right style="thin"><color rgb="FF475569"/></right>
      <top style="thin"><color rgb="FF475569"/></top>
      <bottom style="thin"><color rgb="FF475569"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FFE2E8F0"/></left>
      <right style="thin"><color rgb="FF94A3B8"/></right>
      <top style="thin"><color rgb="FFE2E8F0"/></top>
      <bottom style="thin"><color rgb="FFE2E8F0"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FF94A3B8"/></left>
      <right style="thin"><color rgb="FF94A3B8"/></right>
      <top style="thin"><color rgb="FF94A3B8"/></top>
      <bottom style="thin"><color rgb="FF94A3B8"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FFF59E0B"/></left>
      <right style="thin"><color rgb="FFF59E0B"/></right>
      <top style="thin"><color rgb="FFF59E0B"/></top>
      <bottom style="thin"><color rgb="FFF59E0B"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FF818CF8"/></left>
      <right style="thin"><color rgb="FF818CF8"/></right>
      <top style="thin"><color rgb="FF818CF8"/></top>
      <bottom style="thin"><color rgb="FF818CF8"/></bottom>
    </border>
    <border>
      <left style="medium"><color rgb="FFF43F5E"/></left>
      <right style="medium"><color rgb="FFF43F5E"/></right>
      <top style="medium"><color rgb="FFF43F5E"/></top>
      <bottom style="medium"><color rgb="FFF43F5E"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="12">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="0" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="5" fillId="6" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="7" borderId="4" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="6" fillId="8" borderId="5" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="7" fillId="9" borderId="6" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="8" fillId="10" borderId="7" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="9" fillId="4" borderId="8" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  </cellXfs>
</styleSheet>`;
}

interface CellSpec {
  value?: string;
  style: number;
}

function buildWorksheetXml(params: {
  semLabel: string;
  dayLabel: string;
  sheetBlocks: ScheduleBlock[];
  sheetRooms: Room[];
  insById: Map<string, string>;
  subjByCode: Map<string, Subject>;
}): string {
  const { semLabel, dayLabel, sheetBlocks, sheetRooms, insById, subjByCode } = params;
  const totalCols = Math.max(2, 1 + sheetRooms.length);
  const lastCol = colLetter(totalCols);
  const gridStartRow = 5;
  const totalRows = gridStartRow + (MAX_SLOT - MIN_SLOT) - 1; // 32

  // Matrix of cells [row1Based][col1Based]
  const grid = new Map<string, CellSpec>();
  const setCell = (r: number, c: number, spec: CellSpec) => {
    grid.set(`${r}:${c}`, spec);
  };
  const merges: string[] = [];

  // Banner Rows 1-3
  merges.push(`A1:${lastCol}1`);
  setCell(1, 1, { value: 'COLUMBAN COLLEGE \u2014 CLASS SCHEDULE MATRIX', style: STYLE_TITLE });
  for (let c = 2; c <= totalCols; c += 1) setCell(1, c, { style: STYLE_TITLE });

  merges.push(`A2:${lastCol}2`);
  setCell(2, 1, { value: `${semLabel} \u2022 ${dayLabel}`, style: STYLE_SUBTITLE });
  for (let c = 2; c <= totalCols; c += 1) setCell(2, c, { style: STYLE_SUBTITLE });

  merges.push(`A3:${lastCol}3`);
  setCell(3, 1, {
    value: `Scheduled Blocks: ${sheetBlocks.length}   \u2022   Blue: Standard CCS   \u2022   Amber: Locked / General Education   \u2022   Indigo: Merged Sections`,
    style: STYLE_LEGEND,
  });
  for (let c = 2; c <= totalCols; c += 1) setCell(3, c, { style: STYLE_LEGEND });

  // Header Row 4
  setCell(4, 1, { value: 'Time', style: STYLE_HEADER });
  const roomColByCode = new Map<string, number>();
  sheetRooms.forEach((rm, idx) => {
    const c = idx + 2;
    const code = rm.room_code.toUpperCase();
    roomColByCode.set(code, c);
    setCell(4, c, {
      value: rm.room_type ? `${code}\n${rm.room_type}` : code,
      style: STYLE_HEADER,
    });
  });

  // Base 30-min time rows (Rows 5..32)
  for (let slot = MIN_SLOT; slot < MAX_SLOT; slot += 1) {
    const r = gridStartRow + slot;
    setCell(r, 1, { value: formatSlotLabel(slot), style: STYLE_TIME });
    for (let c = 2; c <= 1 + sheetRooms.length; c += 1) {
      setCell(r, c, { style: STYLE_EMPTY });
    }
  }

  // Group blocks by room
  const blocksByRoom = new Map<string, ScheduleBlock[]>();
  sheetBlocks.forEach((b) => {
    const rc = b.room_code.toUpperCase();
    const list = blocksByRoom.get(rc) ?? [];
    list.push(b);
    blocksByRoom.set(rc, list);
  });

  const resolveStyle = (blk: ScheduleBlock): number => {
    if (blk.is_merged) return STYLE_MERGED;
    if (blk.is_locked) return STYLE_LOCKED_GED;
    const primaryCode = blk.subject_codes[0]?.toUpperCase();
    if (primaryCode) {
      const subj = subjByCode.get(primaryCode);
      const area = subj?.subject_area ?? inferSubjectArea(primaryCode, subj?.subject_name ?? '');
      if (area !== 'College of Computer Studies') return STYLE_LOCKED_GED;
    }
    return STYLE_CCS;
  };

  const formatCard = (blk: ScheduleBlock): string => {
    const subjStr = blk.subject_codes.join(' / ');
    const tags: string[] = [];
    if (blk.is_locked) tags.push('LOCKED');
    if (blk.is_merged) tags.push('MERGED');
    const line1 = tags.length > 0 ? `${subjStr} [${tags.join(' \u00B7 ')}]` : subjStr;
    const line2 = blk.section_codes.join(', ');
    const line3 = insById.get(blk.instructor_id) ?? blk.instructor_id;
    const line4 = `${formatCompactTime(blk.start_slot)}-${formatCompactTime(blk.end_slot)}`;
    return `${line1}\n${line2}\n${line3}\n${line4}`;
  };

  const lunchOccupiedCols = new Set<number>();

  blocksByRoom.forEach((roomBlocks, rc) => {
    const colIdx = roomColByCode.get(rc);
    if (!colIdx) return;
    roomBlocks.sort(
      (a, b) => a.start_slot - b.start_slot || a.end_slot - b.end_slot || a.block_id.localeCompare(b.block_id)
    );
    const slotAnchor = new Map<number, number>();

    for (const blk of roomBlocks) {
      const s0 = Math.max(MIN_SLOT, blk.start_slot);
      const s1 = Math.min(MAX_SLOT, blk.end_slot);
      if (s1 <= s0) continue;

      if (overlapsLunch(s0, s1)) {
        lunchOccupiedCols.add(colIdx);
      }

      const startRow = gridStartRow + s0;
      const endRow = gridStartRow + s1 - 1;
      const card = formatCard(blk);

      const overlapping = new Set<number>();
      for (let s = s0; s < s1; s += 1) {
        const anchor = slotAnchor.get(s);
        if (anchor !== undefined) overlapping.add(anchor);
      }

      if (overlapping.size === 0) {
        const styleId = resolveStyle(blk);
        if (endRow > startRow) {
          const cl = colLetter(colIdx);
          merges.push(`${cl}${startRow}:${cl}${endRow}`);
        }
        setCell(startRow, colIdx, { value: card, style: styleId });
        for (let r = startRow + 1; r <= endRow; r += 1) {
          setCell(r, colIdx, { style: styleId });
        }
        for (let s = s0; s < s1; s += 1) {
          slotAnchor.set(s, startRow);
        }
      } else {
        const targetRow = Math.min(...Array.from(overlapping));
        const existing = grid.get(`${targetRow}:${colIdx}`);
        const mergedText = existing?.value ? `${existing.value}\n[CONFLICT]\n${card}` : card;
        setCell(targetRow, colIdx, { value: mergedText, style: STYLE_CONFLICT });
      }
    }
  });

  // Fixed Lunch Break Band (Rows 15-16: 12:00 PM - 1:00 PM)
  const lunchStartRow = gridStartRow + LUNCH_START_SLOT;
  const lunchEndRow = gridStartRow + LUNCH_END_SLOT - 1;
  for (let slot = LUNCH_START_SLOT; slot < LUNCH_END_SLOT; slot += 1) {
    setCell(gridStartRow + slot, 1, { value: formatSlotLabel(slot), style: STYLE_LUNCH });
  }
  if (sheetRooms.length > 0) {
    const lastRoomCol = 1 + sheetRooms.length;
    let segStart: number | null = null;
    for (let c = 2; c <= lastRoomCol + 1; c += 1) {
      const isFree = c <= lastRoomCol && !lunchOccupiedCols.has(c);
      if (isFree && segStart === null) {
        segStart = c;
      } else if (!isFree && segStart !== null) {
        const startCol: number = segStart;
        const segEnd = c - 1;
        merges.push(`${colLetter(startCol)}${lunchStartRow}:${colLetter(segEnd)}${lunchEndRow}`);
        setCell(lunchStartRow, startCol, {
          value: 'LUNCH BREAK (12:00 PM \u2013 1:00 PM)',
          style: STYLE_LUNCH,
        });
        for (let r = lunchStartRow; r <= lunchEndRow; r += 1) {
          for (let col = startCol; col <= segEnd; col += 1) {
            if (r === lunchStartRow && col === startCol) continue;
            setCell(r, col, { style: STYLE_LUNCH });
          }
        }
        segStart = null;
      }
    }
  }

  // Columns XML
  const colsXml = [
    `<col min="1" max="1" width="15" customWidth="1"/>`,
    ...sheetRooms.map(
      (_, idx) => `<col min="${idx + 2}" max="${idx + 2}" width="24" customWidth="1"/>`
    ),
  ].join('');

  // Rows XML
  const rowHeights: Record<number, number> = { 1: 28, 2: 20, 3: 17, 4: 28 };
  const rowsXml: string[] = [];
  for (let r = 1; r <= totalRows; r += 1) {
    const ht = rowHeights[r] ?? 23;
    const cellsXml: string[] = [];
    for (let c = 1; c <= totalCols; c += 1) {
      const spec = grid.get(`${r}:${c}`);
      if (!spec) continue;
      const ref = `${colLetter(c)}${r}`;
      if (spec.value !== undefined) {
        cellsXml.push(
          `<c r="${ref}" s="${spec.style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(
            spec.value
          )}</t></is></c>`
        );
      } else {
        cellsXml.push(`<c r="${ref}" s="${spec.style}"/>`);
      }
    }
    rowsXml.push(`<row r="${r}" ht="${ht}" customHeight="1">${cellsXml.join('')}</row>`);
  }

  const mergeCellsXml =
    merges.length > 0
      ? `<mergeCells count="${merges.length}">${merges
          .map((m) => `<mergeCell ref="${m}"/>`)
          .join('')}</mergeCells>`
      : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
  <sheetViews>
    <sheetView workbookViewId="0" showGridLines="1">
      <pane xSplit="1" ySplit="4" topLeftCell="B5" activePane="bottomRight" state="frozen"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="23"/>
  <cols>${colsXml}</cols>
  <sheetData>${rowsXml.join('')}</sheetData>
  ${mergeCellsXml}
  <pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.25" footer="0.25"/>
  <pageSetup paperSize="1" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
}

// --- Minimal Standards-Compliant ZIP (STORE) Packer for OOXML ---
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipArchive(files: Array<{ name: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const checksum = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: STORE
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0x5421, true); // Mod date
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory header signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // STORE
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

export function buildScheduleMatrixXlsx(params: {
  semesterDoc?: Semester | null;
  semesterId: string;
  blocks: ScheduleBlock[];
  rooms: Room[];
  instructors: Instructor[];
  subjects: Subject[];
  dayPattern?: string;
}): Uint8Array {
  const { semesterDoc, semesterId, blocks, rooms, instructors, subjects, dayPattern = 'ALL' } =
    params;

  const dayFilter = (dayPattern || 'ALL').trim().toUpperCase();
  const patternsToRender: string[] =
    dayFilter === 'ALL'
      ? [...DAY_PATTERNS]
      : SHEET_SPECS[dayFilter]
        ? [dayFilter]
        : [...DAY_PATTERNS];

  const termFull = semesterDoc ? SEMESTER_FULL[semesterDoc.semester] ?? semesterDoc.semester : '';
  const semLabel = semesterDoc ? `${termFull} SY ${semesterDoc.academic_year}` : semesterId;

  const insById = new Map(instructors.map((i) => [i.instructor_id, i.name]));
  const subjByCode = new Map(subjects.map((s) => [s.subject_code.toUpperCase(), s]));
  const roomsByCode = new Map(rooms.map((r) => [r.room_code.toUpperCase(), r]));

  const sheetEntries = patternsToRender.map((dp, idx) => {
    const spec = SHEET_SPECS[dp];
    const sheetBlocks = blocks.filter((b) => b.day_pattern.toUpperCase() === dp);
    const usedCodes = new Set(sheetBlocks.map((b) => b.room_code.toUpperCase()));

    const sheetRooms: Room[] =
      usedCodes.size > 0
        ? Array.from(usedCodes).map(
            (code) =>
              roomsByCode.get(code) ?? {
                room_code: code,
                room_type: 'Special',
                student_capacity: 40,
              }
          )
        : Array.from(roomsByCode.values());

    sheetRooms.sort(
      (a, b) =>
        (ROOM_TYPE_ORDER[a.room_type] ?? 4) - (ROOM_TYPE_ORDER[b.room_type] ?? 4) ||
        a.room_code.toUpperCase().localeCompare(b.room_code.toUpperCase())
    );

    const xml = buildWorksheetXml({
      semLabel,
      dayLabel: spec.label,
      sheetBlocks,
      sheetRooms,
      insById,
      subjByCode,
    });

    return {
      index: idx + 1,
      rId: `rId${idx + 1}`,
      title: spec.title,
      path: `xl/worksheets/sheet${idx + 1}.xml`,
      relTarget: `worksheets/sheet${idx + 1}.xml`,
      xml,
    };
  });

  const stylesRid = `rId${sheetEntries.length + 1}`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheetEntries
    .map(
      (s) =>
        `<Override PartName="/${s.path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('\n  ')}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheetEntries
      .map(
        (s) =>
          `<sheet name="${escapeXml(s.title)}" sheetId="${s.index}" r:id="${s.rId}"/>`
      )
      .join('\n    ')}
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheetEntries
    .map(
      (s) =>
        `<Relationship Id="${s.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${s.relTarget}"/>`
    )
    .join('\n  ')}
  <Relationship Id="${stylesRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  return buildZipArchive([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/styles.xml', content: buildStylesXml() },
    ...sheetEntries.map((s) => ({ name: s.path, content: s.xml })),
  ]);
}
