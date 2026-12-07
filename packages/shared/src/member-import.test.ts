import { describe, expect, it } from 'vitest';
import type { CalendarDate } from './date';
import { MEMBER_IMPORT_SAMPLE, parseCsv, parseImportDate, readMemberImport } from './member-import';

const today = '2026-12-07' as CalendarDate;

describe('parseCsv', () => {
  it('handles quotes, doubled quotes, commas, newlines in fields, CRLF, BOM and blank lines', () => {
    const text = '﻿Name,Notes\r\n"Verma, Asha","She said ""hi""\nthen left"\r\n\r\nRahul,\n';
    expect(parseCsv(text)).toEqual([
      ['Name', 'Notes'],
      ['Verma, Asha', 'She said "hi"\nthen left'],
      ['Rahul', ''],
    ]);
  });
});

describe('parseImportDate', () => {
  it('reads ISO and day-first dates and rejects impossible ones', () => {
    expect(parseImportDate('2026-03-21')).toBe('2026-03-21');
    expect(parseImportDate('21/03/2026')).toBe('2026-03-21');
    expect(parseImportDate('1.2.2026')).toBe('2026-02-01');
    expect(parseImportDate('31/02/2026')).toBeNull();
    expect(parseImportDate('03/21/2026')).toBeNull();
    expect(parseImportDate('yesterday')).toBeNull();
  });
});

describe('readMemberImport', () => {
  it('accepts the sample file', () => {
    const r = readMemberImport(MEMBER_IMPORT_SAMPLE, today);
    expect(r.fileProblems).toEqual([]);
    expect(r.problems).toEqual([]);
    expect(r.members.map((m) => [m.fullName, m.phone, m.gender, m.marketingOptIn])).toEqual([
      ['Asha Verma', '9876543210', 'FEMALE', true],
      ['Rahul Singh', '+919876543211', 'MALE', false],
    ]);
    expect(r.members[1]!.dateOfBirth).toBe('1990-03-21');
  });

  it('reports file problems and row problems with spreadsheet row numbers', () => {
    expect(readMemberImport('', today).fileProblems).toEqual(['The file is empty']);
    expect(readMemberImport('Name\nA', today).fileProblems).toEqual(['Missing the “Phone” column']);
    const r = readMemberImport('full_name,PHONE,joined on,Extra\nA,123,,x\nB,9876543210,2027-01-01,\nC,9876543210,,', today);
    expect(r.ignoredColumns).toEqual(['Extra']);
    expect(r.problems).toEqual([
      { row: 2, field: 'Phone', message: 'Enter a valid phone number' },
      { row: 3, field: 'Joined on', message: 'Joining date is in the future' },
    ]);
    // Row 3 had a problem, so row 4's phone is the first valid use of it.
    expect(r.members.map((m) => m.row)).toEqual([4]);
  });
});
