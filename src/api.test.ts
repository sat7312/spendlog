import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, BACKUP_APP, STORAGE_KEY, toBackup, type EndfieldBackup, type EntryInput } from './api';

type Failing = 'getItem' | 'setItem';

function stubStorage(failing: Failing[] = [], error: () => Error = () => new DOMException('blocked', 'SecurityError')) {
  const values = new Map<string, string>();
  const setItem = vi.fn((key: string, value: string) => {
    if (failing.includes('setItem')) throw error();
    values.set(key, value);
  });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => {
      if (failing.includes('getItem')) throw error();
      return values.get(key) ?? null;
    },
    setItem,
    removeItem: (key: string) => { values.delete(key); },
  });
  return { values, setItem };
}

const VALID_BACKUP: EndfieldBackup = {
  app: BACKUP_APP,
  version: 1,
  monthlyCap: 150_000,
  entries: [
    { id: 'old-1', type: 'monthly', name: '월정액', amount: 5900, date: '2026-06-01' },
    { id: 'old-2', type: 'originium', name: '오리지늄 1트럭', amount: 93000, date: '2026-06-02', note: '픽업' },
  ],
};

const LEGACY_BACKUP = {
  categories: [
    { id: 'c-mon', name: '월정액', icon: 'ti-calendar' },
    { id: 'c-pass', name: '프로토콜 통행증', icon: 'ti-ticket' },
    { id: 'c-pack', name: '패키지', icon: 'ti-package' },
    { id: 'c-orig', name: '오리지늄 충전', icon: 'ti-diamond' },
    { id: 'c-etc', name: '굿즈', icon: 'ti-palette' },
  ],
  records: [
    { id: 'r1', category: 'c-mon', name: '월간 패스', amount: 5900, date: '2026-06-01' },
    { id: 'r2', category: 'c-pass', name: '시즌 통행증', amount: 12000, date: '2026-06-01' },
    { id: 'r3', category: 'c-pack', name: '헤드헌팅 조합', amount: 20000, date: '2026-06-02' },
    { id: 'r4', category: 'c-orig', name: '1트럭', amount: 93000, date: '2026-06-02' },
    { id: 'r5', category: 'c-etc', name: '아크릴 스탠드', amount: 18000, date: '2026-06-02' },
  ],
};

const entry = (overrides: Partial<EntryInput> = {}): EntryInput => ({
  type: 'pack',
  name: '헤드헌팅 조합',
  amount: 20000,
  date: '2026-06-02',
  ...overrides,
});

let storage: ReturnType<typeof stubStorage>;

beforeEach(() => {
  vi.unstubAllGlobals();
  // UTC로는 2026-06-01이지만 서울 기준으로는 2026-06-02
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-06-01T15:30:00Z'));
  storage = stubStorage();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('서버 요청을 보내면 안 됩니다'); }));
});
afterEach(() => {
  expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('reading, writing, and CRUD', () => {
  it('starts empty without writing anything', async () => {
    await expect(api.data()).resolves.toEqual({ monthlyCap: null, legacyImported: false, entries: [] });
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('adds, updates, and deletes entries with optional notes', async () => {
    const added = await api.addEntry(entry({ name: '  헤드헌팅 조합  ', note: '  레바테인 픽업  ' }));
    expect(added.name).toBe('헤드헌팅 조합');
    expect(added.note).toBe('레바테인 픽업');

    const updated = await api.updateEntry(added.id, entry({ type: 'originium', name: '오리지늄 1트럭', amount: 93000, note: '   ' }));
    expect(updated).toEqual({ id: added.id, type: 'originium', name: '오리지늄 1트럭', amount: 93000, date: '2026-06-02' });
    expect('note' in updated).toBe(false);

    await api.deleteEntry(added.id);
    await expect(api.data()).resolves.toEqual({ monthlyCap: null, legacyImported: false, entries: [] });
  });

  it('returns copies that cannot mutate stored data', async () => {
    await api.restore(VALID_BACKUP);
    const first = await api.data();
    first.entries[0].name = '변조됨';
    first.entries.length = 0;
    const second = await api.data();
    expect(second.entries).toHaveLength(2);
    expect(second.entries[0].name).toBe('월정액');
  });

  it('sets and clears monthlyCap', async () => {
    await expect(api.setMonthlyCap(100_000)).resolves.toBe(100_000);
    expect((await api.data()).monthlyCap).toBe(100_000);
    await expect(api.setMonthlyCap(null)).resolves.toBeNull();
    expect((await api.data()).monthlyCap).toBeNull();
  });

  it('rejects missing entry ids with 404 without mutating storage', async () => {
    await api.restore(VALID_BACKUP);
    const before = storage.values.get(STORAGE_KEY);
    await expect(api.updateEntry('missing', entry())).rejects.toMatchObject({ status: 404 });
    await expect(api.deleteEntry('missing')).rejects.toMatchObject({ status: 404 });
    expect(storage.values.get(STORAGE_KEY)).toBe(before);
  });
});

describe('validation rules', () => {
  it('validates type, name, amount, date, note, and monthlyCap', async () => {
    await expect(api.addEntry(entry({ type: 'invalid' as never }))).rejects.toThrow('지원하지 않는 결제 유형입니다');
    await expect(api.addEntry(entry({ name: '   ' }))).rejects.toThrow('항목명을(를) 1~120자로 입력해 주세요');
    await expect(api.addEntry(entry({ amount: 0 }))).rejects.toThrow('금액은 1원부터 10억 원까지 입력해 주세요');
    await expect(api.addEntry(entry({ amount: 1_000_000_001 }))).rejects.toThrow('금액은 1원부터 10억 원까지 입력해 주세요');
    await expect(api.addEntry(entry({ amount: 12.5 }))).rejects.toThrow('금액은 1원부터 10억 원까지 입력해 주세요');
    await expect(api.addEntry(entry({ date: '1999-12-31' }))).rejects.toThrow('날짜는 2000-01-01부터 오늘까지 입력해 주세요');
    await expect(api.addEntry(entry({ date: '2026-06-03' }))).rejects.toThrow('날짜는 2000-01-01부터 오늘까지 입력해 주세요');
    await expect(api.addEntry(entry({ date: '2026-02-30' }))).rejects.toThrow('날짜는 2000-01-01부터 오늘까지 입력해 주세요');
    await expect(api.addEntry(entry({ note: '가'.repeat(81) }))).rejects.toThrow('메모는 80자 이하로 입력해 주세요');
    await expect(api.setMonthlyCap(0)).rejects.toThrow('월 한도는 1원부터 10억 원까지 입력해 주세요');
  });
});

describe('Endfield backup restore and one-time legacy migration', () => {
  it('restores Endfield backup with fresh IDs and rejects legacy format on normal restore', async () => {
    const restored = await api.restore(VALID_BACKUP);
    expect(restored.monthlyCap).toBe(150_000);
    expect(restored.entries).toHaveLength(2);
    expect(restored.entries[0].id).not.toBe('old-1');

    const exported = toBackup(restored);
    expect(exported.app).toBe(BACKUP_APP);
    expect(exported.version).toBe(1);

    const before = storage.values.get(STORAGE_KEY);
    await expect(api.restore(LEGACY_BACKUP)).rejects.toThrow('올바른 엔드필드 백업 파일이 아닙니다');
    expect(storage.values.get(STORAGE_KEY)).toBe(before);
  });

  it('imports legacy SpendLog JSON exactly once, classifies types, and permanently blocks further legacy imports', async () => {
    const result = await api.importLegacyOnce(LEGACY_BACKUP);
    expect(result.importedCount).toBe(5);
    expect(result.data.legacyImported).toBe(true);
    expect(result.data.entries.map(e => [e.name, e.type, e.note])).toEqual([
      ['월간 패스', 'monthly', undefined],
      ['시즌 통행증', 'pass', undefined],
      ['헤드헌팅 조합', 'pack', undefined],
      ['1트럭', 'originium', undefined],
      ['아크릴 스탠드', 'other', '굿즈'],
    ]);

    const snapshot = storage.values.get(STORAGE_KEY);
    await expect(api.importLegacyOnce(LEGACY_BACKUP)).rejects.toMatchObject({
      status: 409,
      message: '기존 가계부 백업 불러오기는 한 번만 사용할 수 있습니다',
    });
    expect(storage.values.get(STORAGE_KEY)).toBe(snapshot);
  });

  it('does not consume the one-time legacy import when validation fails', async () => {
    await expect(api.importLegacyOnce({ categories: [], records: [{ category: 'missing', name: 'x', amount: 100, date: '2026-06-01' }] }))
      .rejects.toThrow('기록의 카테고리를 찾을 수 없습니다');
    expect((await api.data()).legacyImported).toBe(false);

    // 올바른 파일로 다시 시도하면 정상 이관됩니다.
    const result = await api.importLegacyOnce(LEGACY_BACKUP);
    expect(result.importedCount).toBe(5);
    expect(result.data.legacyImported).toBe(true);
  });
});

describe('storage errors and corruption', () => {
  it('preserves corrupted data and throws 500', async () => {
    storage.values.set(STORAGE_KEY, '{broken');
    await expect(api.data()).rejects.toBeInstanceOf(ApiError);
    await expect(api.data()).rejects.toMatchObject({ status: 500 });
    expect(storage.values.get(STORAGE_KEY)).toBe('{broken');
  });

  it('reports 503 when storage is unavailable and 507 on quota exceeded', async () => {
    stubStorage(['getItem']);
    await expect(api.data()).rejects.toMatchObject({ status: 503 });

    stubStorage(['setItem'], () => new DOMException('full', 'QuotaExceededError'));
    await expect(api.addEntry(entry())).rejects.toMatchObject({ status: 507 });
  });
});
