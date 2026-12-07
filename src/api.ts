export type SpendType = 'monthly' | 'pass' | 'pack' | 'originium' | 'other';
export type SpendEntry = {
  id: string;
  type: SpendType;
  name: string;
  amount: number;
  date: string;
  note?: string;
};
export type EntryInput = Omit<SpendEntry, 'id'>;
export type EndfieldData = {
  monthlyCap: number | null;
  legacyImported: boolean;
  entries: SpendEntry[];
};
export type EndfieldBackup = {
  app: 'endfield-spendlog';
  version: 1;
  monthlyCap: number | null;
  entries: SpendEntry[];
};

export const SPEND_TYPES: readonly { id: SpendType; label: string; code: string; icon: string }[] = [
  { id: 'monthly', label: '월정액', code: 'SUB', icon: 'ti-calendar' },
  { id: 'pass', label: '통행증', code: 'PASS', icon: 'ti-ticket' },
  { id: 'pack', label: '패키지', code: 'PACK', icon: 'ti-package' },
  { id: 'originium', label: '오리지늄', code: 'ORIG', icon: 'ti-diamond' },
  { id: 'other', label: '기타', code: 'ETC', icon: 'ti-dots' },
];
const VALID_TYPES = new Set<string>(SPEND_TYPES.map(t => t.id));

export const STORAGE_KEY = 'endfield_spendlog';
export const BACKUP_APP = 'endfield-spendlog';
const VERSION = 1;
export const MIN_DATE = '2000-01-01';
export const MAX_AMOUNT = 1_000_000_000;
export const MAX_NOTE_LENGTH = 80;
export const TRUCK_PRICE = 93_000;

const STORAGE_UNAVAILABLE = '브라우저 저장소에 접근할 수 없습니다. 브라우저 설정을 확인한 뒤 다시 불러와 주세요';
const STORAGE_CORRUPTED = '저장된 데이터가 손상되었거나 지원하지 않는 형식입니다. 기존 값은 보존했습니다';

/** 저장·검증 오류입니다. 메시지는 화면에 그대로 보여 줍니다. */
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const badRequest = (message: string) => new ApiError(message, 400);
const notFound = (label: string) => new ApiError(`${label}을(를) 찾을 수 없습니다`, 404);
const corrupted = () => new ApiError(STORAGE_CORRUPTED, 500);

function storage(): Storage {
  try {
    const s = globalThis.localStorage;
    if (!s) throw new Error('no storage');
    return s;
  } catch {
    throw new ApiError(STORAGE_UNAVAILABLE, 503);
  }
}

export const seoulToday = () => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
};

/** 실제로 있는 YYYY-MM-DD 날짜인지 확인합니다. 2월 30일처럼 넘치는 날짜는 거부합니다. */
function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function required(value: unknown, label: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed.length < 1 || trimmed.length > 120) throw badRequest(`${label}을(를) 1~120자로 입력해 주세요`);
  return trimmed;
}

function optionalNote(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw badRequest('메모는 문자열로 입력해 주세요');
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.length > MAX_NOTE_LENGTH) throw badRequest(`메모는 ${MAX_NOTE_LENGTH}자 이하로 입력해 주세요`);
  return trimmed;
}

function spendType(value: unknown): SpendType {
  if (typeof value !== 'string' || !VALID_TYPES.has(value)) throw badRequest('지원하지 않는 결제 유형입니다');
  return value as SpendType;
}

function amount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_AMOUNT) {
    throw badRequest('금액은 1원부터 10억 원까지 입력해 주세요');
  }
  return value;
}

function monthlyCap(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_AMOUNT) {
    throw badRequest('월 한도는 1원부터 10억 원까지 입력해 주세요');
  }
  return value;
}

function date(value: unknown): string {
  if (value === undefined || value === null || value === '') throw badRequest('날짜를 입력해 주세요');
  if (!isCalendarDate(value) || value < MIN_DATE || value > seoulToday()) {
    throw badRequest('날짜는 2000-01-01부터 오늘까지 입력해 주세요');
  }
  return value;
}

function newId(): string {
  try { return crypto.randomUUID(); }
  catch { throw new ApiError('새 ID를 만들지 못했습니다. 최신 브라우저에서 다시 시도해 주세요', 500); }
}

/** 저장된 엔드필드 전용 데이터를 읽어 검증합니다. 값이 없으면 빈 상태를 돌려줍니다. */
function read(): EndfieldData {
  let raw: string | null;
  try { raw = storage().getItem(STORAGE_KEY); }
  catch (e) { if (e instanceof ApiError) throw e; throw new ApiError(STORAGE_UNAVAILABLE, 503); }
  if (raw === null) return { monthlyCap: null, legacyImported: false, entries: [] };

  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw corrupted(); }
  if (!isObject(parsed) || parsed.version !== VERSION
      || typeof parsed.legacyImported !== 'boolean'
      || !(parsed.monthlyCap === null || (typeof parsed.monthlyCap === 'number' && Number.isSafeInteger(parsed.monthlyCap) && parsed.monthlyCap >= 1 && parsed.monthlyCap <= MAX_AMOUNT))
      || !Array.isArray(parsed.entries)) throw corrupted();

  const entries: SpendEntry[] = [];
  const ids = new Set<string>();
  for (const item of parsed.entries) {
    if (!isObject(item) || typeof item.id !== 'string' || item.id === '' || ids.has(item.id)
        || typeof item.type !== 'string' || !VALID_TYPES.has(item.type)
        || typeof item.name !== 'string' || item.name.trim() === ''
        || typeof item.amount !== 'number' || !Number.isSafeInteger(item.amount) || item.amount < 1 || item.amount > MAX_AMOUNT
        || !isCalendarDate(item.date)) throw corrupted();
    if (item.note !== undefined && (typeof item.note !== 'string' || item.note.length > MAX_NOTE_LENGTH)) throw corrupted();
    ids.add(item.id);
    const entry: SpendEntry = {
      id: item.id,
      type: item.type as SpendType,
      name: item.name,
      amount: item.amount,
      date: item.date,
    };
    if (item.note && item.note.trim()) entry.note = item.note.trim();
    entries.push(entry);
  }
  return { monthlyCap: parsed.monthlyCap, legacyImported: parsed.legacyImported, entries };
}

/** 전체 데이터를 한 번에 저장합니다. 실패하면 기존 저장값은 그대로 남습니다. */
function write(data: EndfieldData) {
  const raw = JSON.stringify({
    version: VERSION,
    monthlyCap: data.monthlyCap,
    legacyImported: data.legacyImported,
    entries: data.entries,
  });
  try { storage().setItem(STORAGE_KEY, raw); }
  catch (e) {
    if (e instanceof ApiError) throw e;
    const quota = e instanceof DOMException && (e.name === 'QuotaExceededError' || e.code === 22);
    throw new ApiError(quota
      ? '브라우저 저장 공간이 부족해 저장하지 못했습니다. 데이터를 백업한 뒤 브라우저 저장 공간을 확인해 주세요'
      : '브라우저 저장소에 저장하지 못했습니다. 브라우저 설정을 확인해 주세요', 507);
  }
}

function update<T>(change: (data: EndfieldData) => { next: EndfieldData; result: T }): Promise<T> {
  return new Promise(resolve => {
    const { next, result } = change(read());
    write(next);
    resolve(result);
  });
}

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function findEntry(data: EndfieldData, id: string): SpendEntry {
  const found = data.entries.find(e => e.id === id);
  if (!found) throw notFound('결제 기록');
  return found;
}

function entryFields(input: EntryInput): Omit<SpendEntry, 'id'> {
  const note = optionalNote(input?.note);
  const fields: Omit<SpendEntry, 'id'> = {
    type: spendType(input?.type),
    name: required(input?.name, '항목명'),
    amount: amount(input?.amount),
    date: date(input?.date),
  };
  if (note) fields.note = note;
  return fields;
}

/** 기존 SpendLog 카테고리명과 항목명을 바탕으로 엔드필드 결제 유형을 분류합니다. */
function classifyLegacy(categoryName: string, recordName: string): SpendType {
  const text = `${categoryName} ${recordName}`.toLowerCase();
  if (/월정액|월간|monthly/.test(text)) return 'monthly';
  if (/통행증|패스|pass/.test(text)) return 'pass';
  if (/오리지늄|트럭|충전|originium|truck/.test(text)) return 'originium';
  if (/패키지|조합|무기고|장비|헤드헌팅|pack/.test(text)) return 'pack';
  return 'other';
}

function parseEndfieldBackup(input: unknown): { monthlyCap: number | null; entries: SpendEntry[] } {
  if (!isObject(input) || input.app !== BACKUP_APP || input.version !== VERSION || !Array.isArray(input.entries)) {
    throw badRequest('올바른 엔드필드 백업 파일이 아닙니다');
  }
  const cap = monthlyCap(input.monthlyCap ?? null);
  const entries = input.entries.map(item => {
    if (!isObject(item)) throw badRequest('올바른 결제 기록 데이터가 아닙니다');
    const fields = entryFields({
      type: item.type as SpendType,
      name: item.name as string,
      amount: item.amount as number,
      date: item.date as string,
      note: item.note as string | undefined,
    });
    return { id: newId(), ...fields };
  });
  return { monthlyCap: cap, entries };
}

function parseLegacyBackup(input: unknown): SpendEntry[] {
  if (!isObject(input) || !Array.isArray(input.categories) || !Array.isArray(input.records)) {
    throw badRequest('올바른 기존 SpendLog 백업 파일이 아닙니다');
  }
  const categoryNameById = new Map<string, string>();
  for (const c of input.categories) {
    if (!isObject(c)) throw badRequest('올바른 카테고리 데이터가 아닙니다');
    const id = required(c.id, '카테고리 ID');
    const name = required(c.name, '카테고리 이름');
    if (categoryNameById.has(id)) throw badRequest('카테고리 ID가 중복되었습니다');
    categoryNameById.set(id, name);
  }
  return input.records.map(r => {
    if (!isObject(r)) throw badRequest('올바른 기록 데이터가 아닙니다');
    const catName = typeof r.category === 'string' ? categoryNameById.get(r.category) : undefined;
    if (!catName) throw badRequest('기록의 카테고리를 찾을 수 없습니다');
    const name = required(r.name, '항목명');
    const type = classifyLegacy(catName, name);
    const entry: SpendEntry = {
      id: newId(),
      type,
      name,
      amount: amount(r.amount),
      date: date(r.date),
    };
    if (type === 'other') {
      const note = catName.slice(0, MAX_NOTE_LENGTH).trim();
      if (note) entry.note = note;
    }
    return entry;
  });
}

export function toBackup(data: EndfieldData): EndfieldBackup {
  return {
    app: BACKUP_APP,
    version: VERSION,
    monthlyCap: data.monthlyCap,
    entries: copy(data.entries),
  };
}

export const api = {
  data: () => new Promise<EndfieldData>(resolve => resolve(read())),
  addEntry: (input: EntryInput) => update(data => {
    const entry: SpendEntry = { id: newId(), ...entryFields(input) };
    return { next: { ...data, entries: [...data.entries, entry] }, result: copy(entry) };
  }),
  updateEntry: (id: string, input: EntryInput) => update(data => {
    findEntry(data, id);
    const entry: SpendEntry = { id, ...entryFields(input) };
    return {
      next: { ...data, entries: data.entries.map(e => e.id === id ? entry : e) },
      result: copy(entry),
    };
  }),
  deleteEntry: (id: string) => update<void>(data => {
    findEntry(data, id);
    return {
      next: { ...data, entries: data.entries.filter(e => e.id !== id) },
      result: undefined,
    };
  }),
  setMonthlyCap: (cap: number | null) => update(data => {
    const nextCap = monthlyCap(cap);
    return { next: { ...data, monthlyCap: nextCap }, result: nextCap };
  }),
  /** 엔드필드 전용 백업 파일로 전체 데이터를 복원합니다. */
  restore: (input: unknown) => update(data => {
    const parsed = parseEndfieldBackup(input);
    const next: EndfieldData = {
      monthlyCap: parsed.monthlyCap,
      legacyImported: data.legacyImported,
      entries: parsed.entries,
    };
    return { next, result: copy(next) };
  }),
  /** 기존 가계부 형식(categories/records) 백업을 처음 한 번만 이관하고 이후 연결을 영구 해제합니다. */
  importLegacyOnce: (input: unknown) => update(data => {
    if (data.legacyImported) {
      throw new ApiError('기존 가계부 백업 불러오기는 한 번만 사용할 수 있습니다', 409);
    }
    const imported = parseLegacyBackup(input);
    const next: EndfieldData = {
      ...data,
      legacyImported: true,
      entries: [...data.entries, ...imported],
    };
    return { next, result: { importedCount: imported.length, data: copy(next) } };
  }),
};
