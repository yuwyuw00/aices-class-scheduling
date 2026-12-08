import type { DayPattern } from '../types/aices';

export const MIN_SLOT = 0; // 07:00 AM
export const MAX_SLOT = 28; // 09:00 PM
export const LUNCH_START_SLOT = 10; // 12:00 PM
export const LUNCH_END_SLOT = 12; // 01:00 PM
export const DAY_PATTERNS: DayPattern[] = ['MTH', 'TF', 'W', 'S'];

export const DAY_PATTERN_LABELS: Record<DayPattern, string> = {
  MTH: 'Mon / Thu',
  TF: 'Tue / Fri',
  W: 'Wednesday',
  S: 'Saturday',
};

export function slotToTimeStr(slot: number): string {
  const clamped = Math.max(MIN_SLOT, Math.min(MAX_SLOT, slot));
  const totalMins = 7 * 60 + clamped * 30;
  const hour24 = Math.floor(totalMins / 60);
  const minute = totalMins % 60;
  const meridiem = hour24 < 12 ? 'AM' : 'PM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(hour12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${meridiem}`;
}

export function slotTo24hStr(slot: number): string {
  const clamped = Math.max(MIN_SLOT, Math.min(MAX_SLOT, slot));
  const totalMins = 7 * 60 + clamped * 30;
  const hour24 = Math.floor(totalMins / 60);
  const minute = totalMins % 60;
  return `${String(hour24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function timeStrToSlot(value: string): number {
  const raw = value.trim();
  const m12 = raw.match(/^(0?\d|1[0-2]):([0-5]\d)\s*(AM|PM)$/i);
  let hour24 = 7;
  let minute = 0;

  if (m12) {
    const h = parseInt(m12[1], 10);
    minute = parseInt(m12[2], 10);
    const mer = m12[3].toUpperCase();
    hour24 = mer === 'AM' ? (h === 12 ? 0 : h) : h === 12 ? 12 : h + 12;
  } else {
    const m24 = raw.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    if (m24) {
      hour24 = parseInt(m24[1], 10);
      minute = parseInt(m24[2], 10);
    }
  }
  const slot = Math.floor((hour24 * 60 + minute - 7 * 60) / 30);
  return Math.max(MIN_SLOT, Math.min(MAX_SLOT, slot));
}

export function getDurationSlots(dayPattern: DayPattern, weeklyHours: number): number | null {
  const isPaired = dayPattern === 'MTH' || dayPattern === 'TF';
  if (isPaired) {
    if (weeklyHours === 3) return 3; // 1.5 hrs per day
    if (weeklyHours === 5) return 5; // 2.5 hrs per day
    return null;
  }
  if (weeklyHours === 3) return 6; // 3 hrs straight
  if (weeklyHours === 2) return 4; // 2 hrs straight (PATHFIT)
  if (weeklyHours === 5) return 10; // 5 hrs straight
  return null;
}

export function getValidDaysForHours(weeklyHours: number): DayPattern[] {
  if (weeklyHours === 2) return ['W', 'S'];
  return ['MTH', 'TF', 'W', 'S'];
}

export function formatTime12h(value: string): string {
  return slotToTimeStr(timeStrToSlot(value));
}

export function overlapsLunch(startSlot: number, endSlot: number): boolean {
  return startSlot < LUNCH_END_SLOT && endSlot > LUNCH_START_SLOT;
}

export function getValidStartSlots(durationSlots: number, excludeLunch = false): number[] {
  return ALL_START_SLOTS.filter(
    (s) =>
      s + durationSlots <= MAX_SLOT &&
      (!excludeLunch || !overlapsLunch(s, s + durationSlots))
  );
}

export const ALL_START_SLOTS: number[] = Array.from({ length: MAX_SLOT }, (_, i) => i);
export const ALL_END_SLOTS: number[] = Array.from({ length: MAX_SLOT }, (_, i) => i + 1);

