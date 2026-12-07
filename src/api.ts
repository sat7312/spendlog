export type SpendSection = 'billing' | 'goods';
export type BillingType = 'monthly' | 'pass' | 'pack' | 'originium' | 'other';
export type GoodsType = 'acrylic' | 'figure' | 'apparel' | 'book' | 'goods-other';
export type SpendType = BillingType | GoodsType;

export type SpendEntry = {
  id: string;
  section: SpendSection;
  type: SpendType;
  name: string;
  amount: number;
  date: string;
  note?: string;
};
export type QuickPreset<T extends SpendType = SpendType> = {
  id: string;
  type: T;
  name: string;
  amount?: number;
};
export type BillingPreset = QuickPreset<BillingType>;
export type GoodsPreset = QuickPreset<GoodsType>;
export type QuickPresetInput<T extends SpendType = SpendType> = Omit<QuickPreset<T>, 'id'>;
export type EntryInput = Omit<SpendEntry, 'id'>;
export type EndfieldData = {
  monthlyCap: number | null;
  goodsMonthlyCap: number | null;
  billingPresets: BillingPreset[];
  goodsPresets: GoodsPreset[];
  entries: SpendEntry[];
};
export type EndfieldBackup = {
  app: 'endfield-spendlog';
  version: 1;
  monthlyCap: number | null;
  goodsMonthlyCap: number | null;
  billingPresets: BillingPreset[];
  goodsPresets: GoodsPreset[];
  entries: SpendEntry[];
};

export type TypeMeta<T extends SpendType = SpendType> = {
  id: T;
  label: string;
  code: string;
  icon: string;
};

export const BILLING_TYPES: readonly TypeMeta<BillingType>[] = [
  { id: 'monthly', label: '월정액', code: 'SUB', icon: 'ti-calendar' },
  { id: 'pass', label: '패스', code: 'PASS', icon: 'ti-ticket' },
  { id: 'pack', label: '패키지', code: 'PACK', icon: 'ti-package' },
  { id: 'originium', label: '오리지늄', code: 'ORIG', icon: 'ti-diamond' },
  { id: 'other', label: '기타', code: 'ETC', icon: 'ti-dots' },
];

export const GOODS_TYPES: readonly TypeMeta<GoodsType>[] = [
  { id: 'acrylic', label: '아크릴·키링', code: 'ACRY', icon: 'ti-sparkles' },
  { id: 'figure', label: '피규어', code: 'FIG', icon: 'ti-trophy' },
  { id: 'apparel', label: '의류·잡화', code: 'WEAR', icon: 'ti-shirt' },
  { id: 'book', label: '도서·음반', code: 'MEDIA', icon: 'ti-book' },
  { id: 'goods-other', label: '기타 굿즈', code: 'ETC', icon: 'ti-dots' },
];

export const DEFAULT_BILLING_PRESETS: readonly BillingPreset[] = [
  { id: 'bp-monthly', type: 'monthly', name: '월정액', amount: 5900 },
  { id: 'bp-pass', type: 'pass', name: '패스', amount: 12000 },
  { id: 'bp-starter', type: 'pack', name: '장비 특가 패키지', amount: 1200 },
  { id: 'bp-weapon', type: 'pack', name: '스페셜 무기고 패키지', amount: 18000 },
  { id: 'bp-headhunt', type: 'pack', name: '헤드헌팅 조합', amount: 20000 },
  { id: 'bp-protocol', type: 'pack', name: '프로토콜 기원 조합', amount: 40000 },
  { id: 'bp-truck', type: 'originium', name: '오리지늄 1트럭', amount: 93000 },
];

export const DEFAULT_GOODS_PRESETS: readonly GoodsPreset[] = [
  { id: 'gp-stand', type: 'acrylic', name: '아크릴 스탠드' },
  { id: 'gp-keyring', type: 'acrylic', name: '키링 / 배지' },
  { id: 'gp-figure', type: 'figure', name: '피규어' },
  { id: 'gp-apparel', type: 'apparel', name: '의류 / 잡화' },
  { id: 'gp-artbook', type: 'book', name: '아트북 / 음반' },
];
const defaultBillingPresets = (): BillingPreset[] => DEFAULT_BILLING_PRESETS.map(p => ({ ...p }));
const defaultGoodsPresets = (): GoodsPreset[] => DEFAULT_GOODS_PRESETS.map(p => ({ ...p }));

export const SPEND_TYPES: readonly TypeMeta[] = [...BILLING_TYPES, ...GOODS_TYPES];
const BILLING_TYPE_SET = new Set<string>(BILLING_TYPES.map(t => t.id));
const GOODS_TYPE_SET = new Set<string>(GOODS_TYPES.map(t => t.id));

export const STORAGE_KEY = 'endfield_spendlog';
export const BACKUP_APP = 'endfield-spendlog';
const VERSION = 1;
export const MIN_DATE = '2000-01-01';
export const MAX_AMOUNT = 1_000_000_000;
export const MAX_NOTE_LENGTH = 80;
export const MAX_PRESET_NAME_LENGTH = 60;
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

function spendSection(value: unknown): SpendSection {
  if (value !== 'billing' && value !== 'goods') throw badRequest('지원하지 않는 분류입니다');
  return value;
}

function spendTypeFor(section: SpendSection, value: unknown): SpendType {
  const valid = section === 'billing' ? BILLING_TYPE_SET : GOODS_TYPE_SET;
  if (typeof value !== 'string' || !valid.has(value)) throw badRequest('지원하지 않는 결제 유형입니다');
  return value as SpendType;
}

/** section 필드가 없던 기존 endfield_spendlog 기록에서 굿즈 항목을 자동 분류합니다. */
function inferGoodsType(text: string): GoodsType | null {
  const lower = text.toLowerCase();
  if (/피규어|figure|넨도|스태츄/.test(lower)) return 'figure';
  if (/아크릴|키링|스탠드|배지|뱃지|코스터|포토카드|acrylic|keyring/.test(lower)) return 'acrylic';
  if (/의류|후드|티셔츠|자켓|모자|가방|파우치|장패드|머그|쿠션|담요|인형|apparel/.test(lower)) return 'apparel';
  if (/아트북|설정집|도서|화보|음반|ost|앨범|lp|cd|포스터/.test(lower)) return 'book';
  if (/굿즈|goods|팝업|스토어|merch/.test(lower)) return 'goods-other';
  return null;
}

function resolveSectionAndType(
  rawSection: unknown,
  rawType: unknown,
  name: string,
  note: string | undefined,
): { section: SpendSection; type: SpendType } | null {
  if (rawSection !== undefined) {
    if (rawSection !== 'billing' && rawSection !== 'goods') return null;
    const valid = rawSection === 'billing' ? BILLING_TYPE_SET : GOODS_TYPE_SET;
    if (typeof rawType !== 'string' || !valid.has(rawType)) return null;
    return { section: rawSection, type: rawType as SpendType };
  }
  if (typeof rawType !== 'string') return null;
  if (GOODS_TYPE_SET.has(rawType)) return { section: 'goods', type: rawType as GoodsType };
  if (rawType === 'other') {
    const inferred = inferGoodsType(`${name} ${note ?? ''}`);
    if (inferred) return { section: 'goods', type: inferred };
    return { section: 'billing', type: 'other' };
  }
  if (BILLING_TYPE_SET.has(rawType)) return { section: 'billing', type: rawType as BillingType };
  return null;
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

function isValidStoredCap(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= MAX_AMOUNT);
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

function presetFields(section: SpendSection, input: QuickPresetInput): Omit<QuickPreset, 'id'> {
  const type = spendTypeFor(section, input?.type);
  const trimmed = typeof input?.name === 'string' ? input.name.trim() : '';
  if (trimmed.length < 1 || trimmed.length > MAX_PRESET_NAME_LENGTH) {
    throw badRequest(`빠른 기록 이름을 1~${MAX_PRESET_NAME_LENGTH}자로 입력해 주세요`);
  }
  const fields: Omit<QuickPreset, 'id'> = { type, name: trimmed };
  if (input?.amount !== undefined && input?.amount !== null) {
    fields.amount = amount(input.amount);
  }
  return fields;
}

function parseStoredPresets<T extends SpendType>(
  raw: unknown,
  validTypes: Set<string>,
  fallback: () => QuickPreset<T>[],
): QuickPreset<T>[] | null {
  if (raw === undefined) return fallback();
  if (!Array.isArray(raw)) return null;
  const presets: QuickPreset<T>[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    if (!isObject(item) || typeof item.id !== 'string' || item.id === '' || ids.has(item.id)
        || typeof item.type !== 'string' || !validTypes.has(item.type)
        || typeof item.name !== 'string' || item.name.trim() === '' || item.name.trim().length > MAX_PRESET_NAME_LENGTH) {
      return null;
    }
    if (item.amount !== undefined
        && (typeof item.amount !== 'number' || !Number.isSafeInteger(item.amount) || item.amount < 1 || item.amount > MAX_AMOUNT)) {
      return null;
    }
    ids.add(item.id);
    const preset: QuickPreset<T> = { id: item.id, type: item.type as T, name: item.name.trim() };
    if (item.amount !== undefined) preset.amount = item.amount;
    presets.push(preset);
  }
  return presets;
}

/** 저장된 엔드필드 전용 데이터를 읽어 검증합니다. 값이 없으면 빈 상태를 돌려줍니다. */
function read(): EndfieldData {
  let raw: string | null;
  try { raw = storage().getItem(STORAGE_KEY); }
  catch (e) { if (e instanceof ApiError) throw e; throw new ApiError(STORAGE_UNAVAILABLE, 503); }
  if (raw === null) {
    return {
      monthlyCap: null,
      goodsMonthlyCap: null,
      billingPresets: defaultBillingPresets(),
      goodsPresets: defaultGoodsPresets(),
      entries: [],
    };
  }

  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw corrupted(); }
  if (!isObject(parsed) || parsed.version !== VERSION
      || !isValidStoredCap(parsed.monthlyCap)
      || (parsed.goodsMonthlyCap !== undefined && !isValidStoredCap(parsed.goodsMonthlyCap))
      || !Array.isArray(parsed.entries)) throw corrupted();

  const billingPresets = parseStoredPresets<BillingType>(parsed.billingPresets, BILLING_TYPE_SET, defaultBillingPresets);
  const goodsPresets = parseStoredPresets<GoodsType>(parsed.goodsPresets, GOODS_TYPE_SET, defaultGoodsPresets);
  if (billingPresets === null || goodsPresets === null) throw corrupted();

  const entries: SpendEntry[] = [];
  const ids = new Set<string>();
  for (const item of parsed.entries) {
    if (!isObject(item) || typeof item.id !== 'string' || item.id === '' || ids.has(item.id)
        || typeof item.name !== 'string' || item.name.trim() === ''
        || typeof item.amount !== 'number' || !Number.isSafeInteger(item.amount) || item.amount < 1 || item.amount > MAX_AMOUNT
        || !isCalendarDate(item.date)) throw corrupted();
    if (item.note !== undefined && (typeof item.note !== 'string' || item.note.length > MAX_NOTE_LENGTH)) throw corrupted();
    const trimmedNote = item.note?.trim() || undefined;
    const resolved = resolveSectionAndType(item.section, item.type, item.name, trimmedNote);
    if (!resolved) throw corrupted();
    ids.add(item.id);
    const entry: SpendEntry = {
      id: item.id,
      section: resolved.section,
      type: resolved.type,
      name: item.name,
      amount: item.amount,
      date: item.date,
    };
    if (trimmedNote) entry.note = trimmedNote;
    entries.push(entry);
  }
  return {
    monthlyCap: parsed.monthlyCap,
    goodsMonthlyCap: parsed.goodsMonthlyCap ?? null,
    billingPresets,
    goodsPresets,
    entries,
  };
}

/** 전체 데이터를 한 번에 저장합니다. 실패하면 기존 저장값은 그대로 남습니다. */
function write(data: EndfieldData) {
  const raw = JSON.stringify({
    version: VERSION,
    monthlyCap: data.monthlyCap,
    goodsMonthlyCap: data.goodsMonthlyCap,
    billingPresets: data.billingPresets,
    goodsPresets: data.goodsPresets,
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

function findPreset(data: EndfieldData, section: SpendSection, id: string): QuickPreset {
  const list = section === 'billing' ? data.billingPresets : data.goodsPresets;
  const found = list.find(p => p.id === id);
  if (!found) throw notFound('빠른 기록');
  return found;
}

function entryFields(input: EntryInput): Omit<SpendEntry, 'id'> {
  const section = spendSection(input?.section);
  const note = optionalNote(input?.note);
  const fields: Omit<SpendEntry, 'id'> = {
    section,
    type: spendTypeFor(section, input?.type),
    name: required(input?.name, '항목명'),
    amount: amount(input?.amount),
    date: date(input?.date),
  };
  if (note) fields.note = note;
  return fields;
}

function parseBackupPresets<T extends SpendType>(
  raw: unknown,
  section: SpendSection,
  fallback: () => QuickPreset<T>[],
): QuickPreset<T>[] {
  if (raw === undefined) return fallback();
  if (!Array.isArray(raw)) throw badRequest('올바른 빠른 기록 데이터가 아닙니다');
  return raw.map(item => {
    if (!isObject(item)) throw badRequest('올바른 빠른 기록 데이터가 아닙니다');
    return {
      id: newId(),
      ...(presetFields(section, {
        type: item.type as T,
        name: item.name as string,
        amount: item.amount as number | undefined,
      }) as Omit<QuickPreset<T>, 'id'>),
    };
  });
}

function parseEndfieldBackup(input: unknown): EndfieldData {
  if (!isObject(input) || input.app !== BACKUP_APP || input.version !== VERSION || !Array.isArray(input.entries)) {
    throw badRequest('올바른 엔드필드 백업 파일이 아닙니다');
  }
  const cap = monthlyCap(input.monthlyCap ?? null);
  const goodsCap = monthlyCap(input.goodsMonthlyCap ?? null);
  const billingPresets = parseBackupPresets<BillingType>(input.billingPresets, 'billing', defaultBillingPresets);
  const goodsPresets = parseBackupPresets<GoodsType>(input.goodsPresets, 'goods', defaultGoodsPresets);
  const entries = input.entries.map(item => {
    if (!isObject(item)) throw badRequest('올바른 결제 기록 데이터가 아닙니다');
    const name = required(item.name, '항목명');
    const note = optionalNote(item.note);
    const resolved = resolveSectionAndType(item.section, item.type, name, note);
    if (!resolved) throw badRequest('지원하지 않는 결제 유형입니다');
    const entry: SpendEntry = {
      id: newId(),
      section: resolved.section,
      type: resolved.type,
      name,
      amount: amount(item.amount),
      date: date(item.date),
    };
    if (note) entry.note = note;
    return entry;
  });
  return { monthlyCap: cap, goodsMonthlyCap: goodsCap, billingPresets, goodsPresets, entries };
}

export function toBackup(data: EndfieldData): EndfieldBackup {
  return {
    app: BACKUP_APP,
    version: VERSION,
    monthlyCap: data.monthlyCap,
    goodsMonthlyCap: data.goodsMonthlyCap,
    billingPresets: copy(data.billingPresets),
    goodsPresets: copy(data.goodsPresets),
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
  addPreset: (section: SpendSection, input: QuickPresetInput) => update(data => {
    const preset: QuickPreset = { id: newId(), ...presetFields(section, input) };
    const next = section === 'billing'
      ? { ...data, billingPresets: [...data.billingPresets, preset as BillingPreset] }
      : { ...data, goodsPresets: [...data.goodsPresets, preset as GoodsPreset] };
    return { next, result: copy(preset) };
  }),
  updatePreset: (section: SpendSection, id: string, input: QuickPresetInput) => update(data => {
    findPreset(data, section, id);
    const preset: QuickPreset = { id, ...presetFields(section, input) };
    const next = section === 'billing'
      ? { ...data, billingPresets: data.billingPresets.map(p => p.id === id ? preset as BillingPreset : p) }
      : { ...data, goodsPresets: data.goodsPresets.map(p => p.id === id ? preset as GoodsPreset : p) };
    return { next, result: copy(preset) };
  }),
  deletePreset: (section: SpendSection, id: string) => update<void>(data => {
    findPreset(data, section, id);
    const next = section === 'billing'
      ? { ...data, billingPresets: data.billingPresets.filter(p => p.id !== id) }
      : { ...data, goodsPresets: data.goodsPresets.filter(p => p.id !== id) };
    return { next, result: undefined };
  }),
  reorderPresets: (section: SpendSection, ids: string[]) => update(data => {
    const list = section === 'billing' ? data.billingPresets : data.goodsPresets;
    if (!Array.isArray(ids) || ids.length !== list.length) {
      throw badRequest('빠른 기록 순서 정보가 올바르지 않습니다');
    }
    const byId = new Map<string, QuickPreset>(list.map(p => [p.id, p]));
    const seen = new Set<string>();
    const reordered: QuickPreset[] = [];
    for (const id of ids) {
      if (typeof id !== 'string' || seen.has(id)) throw badRequest('빠른 기록 순서 정보가 올바르지 않습니다');
      const item = byId.get(id);
      if (!item) throw badRequest('빠른 기록 순서 정보가 올바르지 않습니다');
      seen.add(id);
      reordered.push(item);
    }
    const next = section === 'billing'
      ? { ...data, billingPresets: reordered as BillingPreset[] }
      : { ...data, goodsPresets: reordered as GoodsPreset[] };
    return { next, result: copy(reordered) };
  }),
  setMonthlyCap: (section: SpendSection, cap: number | null) => update(data => {
    const nextCap = monthlyCap(cap);
    const next = section === 'billing'
      ? { ...data, monthlyCap: nextCap }
      : { ...data, goodsMonthlyCap: nextCap };
    return { next, result: nextCap };
  }),
  /** 엔드필드 전용 백업 파일로 전체 데이터를 복원합니다. */
  restore: (input: unknown) => update(() => {
    const next = parseEndfieldBackup(input);
    return { next, result: copy(next) };
  }),
};
