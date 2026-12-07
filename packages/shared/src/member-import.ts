/**
 * Member CSV import: parsing and row validation, shared by the upload screen (instant checks)
 * and the worker (the authoritative pass). Imports create member profiles only; memberships are
 * sold afterwards so every rupee still goes through the billing rules.
 */
import { z } from 'zod';
import { type CalendarDate, isCalendarDate } from './date';
import { MAX_IMPORT_ROWS } from './schemas/messaging';
import { emailSchema, nameSchema, phoneSchema } from './schemas/common';
import { type GENDERS } from './schemas/members';

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF, an optional UTF-8 BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Drop blank lines (a trailing newline, empty rows from spreadsheets).
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

export const MEMBER_IMPORT_COLUMNS = [
  { key: 'fullName', label: 'Name', required: true, aliases: ['name', 'full name', 'member name'] },
  { key: 'phone', label: 'Phone', required: true, aliases: ['phone', 'mobile', 'phone number', 'mobile number', 'contact'] },
  { key: 'email', label: 'Email', required: false, aliases: ['email', 'e-mail', 'email address'] },
  { key: 'dateOfBirth', label: 'Date of birth', required: false, aliases: ['date of birth', 'dob', 'birthday', 'birth date'] },
  { key: 'gender', label: 'Gender', required: false, aliases: ['gender', 'sex'] },
  { key: 'joinedOn', label: 'Joined on', required: false, aliases: ['joined on', 'joined', 'join date', 'joining date', 'date joined'] },
  { key: 'address', label: 'Address', required: false, aliases: ['address'] },
  { key: 'emergencyContactName', label: 'Emergency contact', required: false, aliases: ['emergency contact', 'emergency contact name'] },
  { key: 'emergencyContactPhone', label: 'Emergency phone', required: false, aliases: ['emergency phone', 'emergency contact phone'] },
  { key: 'notes', label: 'Notes', required: false, aliases: ['notes', 'remarks', 'comments'] },
  { key: 'marketingOptIn', label: 'Promotions', required: false, aliases: ['promotions', 'marketing', 'marketing opt-in', 'promotions opt-in'] },
] as const;
export type ImportField = (typeof MEMBER_IMPORT_COLUMNS)[number]['key'];

/** A ready-made header line for the downloadable sample file. */
export const MEMBER_IMPORT_SAMPLE = [
  MEMBER_IMPORT_COLUMNS.map((c) => c.label).join(','),
  'Asha Verma,9876543210,asha@example.com,1994-08-21,Female,2026-01-15,,,,,yes',
  'Rahul Singh,+91 98765 43211,,21/03/1990,M,,,,,"Prefers mornings",no',
].join('\r\n');

const norm = (s: string) => s.trim().toLowerCase().replace(/[_\s]+/g, ' ');

/** Accepts 2026-03-21, 21/03/2026, 21-03-2026 and 21.03.2026 (day first, as written in India). */
export function parseImportDate(value: string): CalendarDate | null {
  const v = value.trim();
  if (isCalendarDate(v)) return v;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return isCalendarDate(iso) ? (iso as CalendarDate) : null;
}

const GENDER_WORDS: Record<string, (typeof GENDERS)[number]> = {
  f: 'FEMALE',
  female: 'FEMALE',
  woman: 'FEMALE',
  m: 'MALE',
  male: 'MALE',
  man: 'MALE',
  o: 'OTHER',
  other: 'OTHER',
  'prefer not to say': 'UNDISCLOSED',
  undisclosed: 'UNDISCLOSED',
};

const YES = new Set(['yes', 'y', 'true', '1']);
const NO = new Set(['no', 'n', 'false', '0', '']);

export interface ImportProblem {
  row: number;
  field?: string;
  message: string;
}

export interface ImportedMember {
  row: number;
  fullName: string;
  phone: string;
  email: string | null;
  dateOfBirth: CalendarDate | null;
  gender: (typeof GENDERS)[number] | null;
  joinedOn: CalendarDate | null;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string | null;
  notes: string;
  marketingOptIn: boolean;
}

export interface ImportReadResult {
  /** File-level problems (missing columns, too many rows). Nothing is imported when present. */
  fileProblems: string[];
  /** Columns that were not recognised and will be ignored. */
  ignoredColumns: string[];
  totalRows: number;
  members: ImportedMember[];
  problems: ImportProblem[];
}

const textField = (max: number) => z.string().trim().max(max, `At most ${max} characters`);

/**
 * Reads and validates a CSV. Row numbers count the header as row 1, matching what a spreadsheet
 * shows. Rows with a problem are reported and left out; the rest are returned. Duplicate phone
 * numbers inside the file keep only the first row.
 */
export function readMemberImport(text: string, today: CalendarDate): ImportReadResult {
  const rows = parseCsv(text);
  const result: ImportReadResult = { fileProblems: [], ignoredColumns: [], totalRows: 0, members: [], problems: [] };
  const header = rows[0];
  if (!header) {
    result.fileProblems.push('The file is empty');
    return result;
  }

  const index = new Map<ImportField, number>();
  header.forEach((h, i) => {
    const col = MEMBER_IMPORT_COLUMNS.find((c) => (c.aliases as readonly string[]).includes(norm(h)));
    if (col && !index.has(col.key)) index.set(col.key, i);
    else if (h.trim()) result.ignoredColumns.push(h.trim());
  });
  for (const c of MEMBER_IMPORT_COLUMNS) {
    if (c.required && !index.has(c.key)) result.fileProblems.push(`Missing the “${c.label}” column`);
  }
  const body = rows.slice(1);
  result.totalRows = body.length;
  if (body.length === 0) result.fileProblems.push('The file has a header but no members');
  if (body.length > MAX_IMPORT_ROWS) result.fileProblems.push(`At most ${MAX_IMPORT_ROWS} members per file (this one has ${body.length})`);
  if (result.fileProblems.length) return result;

  const seenPhones = new Map<string, number>();
  body.forEach((cells, i) => {
    const row = i + 2;
    const get = (k: ImportField) => (index.has(k) ? (cells[index.get(k)!] ?? '').trim() : '');
    const problems: ImportProblem[] = [];
    const check = <T>(field: ImportField, label: string, parsed: { success: true; data: T } | { success: false; error: z.ZodError }) => {
      if (parsed.success) return parsed.data;
      problems.push({ row, field: label, message: parsed.error.issues[0]?.message ?? 'Invalid' });
      return null;
    };
    const label = (k: ImportField) => MEMBER_IMPORT_COLUMNS.find((c) => c.key === k)!.label;

    const fullName = check('fullName', label('fullName'), nameSchema.safeParse(get('fullName')));
    const phone = check('phone', label('phone'), phoneSchema.safeParse(get('phone')));
    const email = get('email') ? check('email', label('email'), emailSchema.safeParse(get('email'))) : null;
    const emergencyContactPhone = get('emergencyContactPhone')
      ? check('emergencyContactPhone', label('emergencyContactPhone'), phoneSchema.safeParse(get('emergencyContactPhone')))
      : null;
    const address = check('address', label('address'), textField(500).safeParse(get('address'))) ?? '';
    const emergencyContactName = check('emergencyContactName', label('emergencyContactName'), textField(120).safeParse(get('emergencyContactName'))) ?? '';
    const notes = check('notes', label('notes'), textField(2000).safeParse(get('notes'))) ?? '';

    let dateOfBirth: CalendarDate | null = null;
    if (get('dateOfBirth')) {
      dateOfBirth = parseImportDate(get('dateOfBirth'));
      if (!dateOfBirth) problems.push({ row, field: label('dateOfBirth'), message: 'Use a date like 2026-03-21 or 21/03/2026' });
      else if (dateOfBirth > today) problems.push({ row, field: label('dateOfBirth'), message: 'Date of birth is in the future' });
    }
    let joinedOn: CalendarDate | null = null;
    if (get('joinedOn')) {
      joinedOn = parseImportDate(get('joinedOn'));
      if (!joinedOn) problems.push({ row, field: label('joinedOn'), message: 'Use a date like 2026-03-21 or 21/03/2026' });
      else if (joinedOn > today) problems.push({ row, field: label('joinedOn'), message: 'Joining date is in the future' });
    }
    let gender: ImportedMember['gender'] = null;
    if (get('gender')) {
      gender = GENDER_WORDS[norm(get('gender'))] ?? null;
      if (!gender) problems.push({ row, field: label('gender'), message: 'Use Female, Male, Other or leave it blank' });
    }
    const promo = norm(get('marketingOptIn'));
    if (!YES.has(promo) && !NO.has(promo)) problems.push({ row, field: label('marketingOptIn'), message: 'Use yes or no' });

    // Only a row that will be imported claims its phone number.
    const first = phone ? seenPhones.get(phone) : undefined;
    if (first) problems.push({ row, field: label('phone'), message: `Same phone number as row ${first}` });

    if (problems.length) {
      result.problems.push(...problems);
      return;
    }
    seenPhones.set(phone!, row);
    result.members.push({
      row,
      fullName: fullName!,
      phone: phone!,
      email,
      dateOfBirth,
      gender,
      joinedOn,
      address,
      emergencyContactName,
      emergencyContactPhone,
      notes,
      marketingOptIn: YES.has(promo),
    });
  });
  return result;
}
