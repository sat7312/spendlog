import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, BACKUP_APP, DEFAULT_BILLING_PRESETS, DEFAULT_GOODS_PRESETS, STORAGE_KEY, toBackup, type EndfieldBackup, type EntryInput } from './api';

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
  goodsMonthlyCap: 80_000,
  billingPresets: [{ id: 'bp1', type: 'monthly', name: '월정액', amount: 5900 }],
  goodsPresets: [{ id: 'p1', type: 'acrylic', name: '아크릴 스탠드', amount: 22000 }],
  entries: [
    { id: 'old-1', section: 'billing', type: 'monthly', name: '월정액', amount: 5900, date: '2026-06-01' },
    { id: 'old-2', section: 'billing', type: 'originium', name: '오리지늄 1트럭', amount: 93000, date: '2026-06-02', note: '픽업' },
    { id: 'old-3', section: 'goods', type: 'acrylic', name: '관리자 아크릴 스탠드', amount: 22000, date: '2026-06-02', note: '공식 스토어' },
  ],
};

const entry = (overrides: Partial<EntryInput> = {}): EntryInput => ({
  section: 'billing',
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
    await expect(api.data()).resolves.toEqual({
      monthlyCap: null,
      goodsMonthlyCap: null,
      billingPresets: DEFAULT_BILLING_PRESETS,
      goodsPresets: DEFAULT_GOODS_PRESETS,
      entries: [],
    });
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('adds, updates, moves between billing and goods, and deletes entries', async () => {
    const added = await api.addEntry(entry({ name: '  헤드헌팅 조합  ', note: '  레바테인 픽업  ' }));
    expect(added.section).toBe('billing');
    expect(added.name).toBe('헤드헌팅 조합');
    expect(added.note).toBe('레바테인 픽업');

    const moved = await api.updateEntry(added.id, {
      section: 'goods',
      type: 'figure',
      name: '관리자 피규어',
      amount: 140000,
      date: '2026-06-02',
      note: '   ',
    });
    expect(moved).toEqual({
      id: added.id,
      section: 'goods',
      type: 'figure',
      name: '관리자 피규어',
      amount: 140000,
      date: '2026-06-02',
    });
    expect('note' in moved).toBe(false);

    await api.deleteEntry(added.id);
    await expect(api.data()).resolves.toEqual({
      monthlyCap: null,
      goodsMonthlyCap: null,
      billingPresets: DEFAULT_BILLING_PRESETS,
      goodsPresets: DEFAULT_GOODS_PRESETS,
      entries: [],
    });
  });

  it('adds, updates, and deletes both default and custom presets in billing and goods', async () => {
    // 기존 과금 기본 프리셋 수정 및 삭제
    const updatedDefault = await api.updatePreset('billing', 'bp-monthly', { type: 'monthly', name: '월정액 (PC)', amount: 5500 });
    expect(updatedDefault).toEqual({ id: 'bp-monthly', type: 'monthly', name: '월정액 (PC)', amount: 5500 });
    await api.deletePreset('billing', 'bp-starter');
    expect((await api.data()).billingPresets.some(p => p.id === 'bp-starter')).toBe(false);

    // 굿즈 프리셋 추가·수정·삭제
    const created = await api.addPreset('goods', { type: 'book', name: '  공식 설정집  ', amount: 38000 });
    expect(created).toMatchObject({ type: 'book', name: '공식 설정집', amount: 38000 });

    const updated = await api.updatePreset('goods', created.id, { type: 'acrylic', name: '아크릴 코스터' });
    expect(updated).toEqual({ id: created.id, type: 'acrylic', name: '아크릴 코스터' });
    expect('amount' in updated).toBe(false);

    await api.deletePreset('goods', created.id);
    expect((await api.data()).goodsPresets.some(p => p.id === created.id)).toBe(false);
    await expect(api.deletePreset('goods', 'missing')).rejects.toMatchObject({ status: 404 });
    await expect(api.addPreset('goods', { type: 'originium', name: '잘못된 유형' })).rejects.toThrow('지원하지 않는 결제 유형입니다');
    await expect(api.addPreset('billing', { type: 'acrylic', name: '잘못된 유형' })).rejects.toThrow('지원하지 않는 결제 유형입니다');
  });

  it('reorders presets and rejects invalid id permutations', async () => {
    const initialIds = DEFAULT_GOODS_PRESETS.map(p => p.id);
    const reversed = [...initialIds].reverse();
    const reordered = await api.reorderPresets('goods', reversed);
    expect(reordered.map(p => p.id)).toEqual(reversed);
    expect((await api.data()).goodsPresets.map(p => p.id)).toEqual(reversed);

    await expect(api.reorderPresets('goods', [initialIds[0]])).rejects.toThrow('빠른 기록 순서 정보가 올바르지 않습니다');
    await expect(api.reorderPresets('goods', [...initialIds.slice(1), 'unknown'])).rejects.toThrow('빠른 기록 순서 정보가 올바르지 않습니다');
  });

  it('automatically classifies pre-split stored entries without section field', async () => {
    storage.values.set(STORAGE_KEY, JSON.stringify({
      version: 1,
      monthlyCap: 100_000,
      entries: [
        { id: 'e1', type: 'monthly', name: '월정액', amount: 5900, date: '2026-06-01' },
        { id: 'e2', type: 'other', name: '관리자 아크릴 스탠드', amount: 22000, date: '2026-06-01', note: '굿즈' },
        { id: 'e3', type: 'other', name: '팝업 방문 구매', amount: 35000, date: '2026-06-02', note: '굿즈' },
        { id: 'e4', type: 'other', name: '웹상점 기타 결제', amount: 3000, date: '2026-06-02' },
      ],
    }));

    const loaded = await api.data();
    expect(loaded.monthlyCap).toBe(100_000);
    expect(loaded.goodsMonthlyCap).toBeNull();
    expect(loaded.entries.map(e => [e.id, e.section, e.type])).toEqual([
      ['e1', 'billing', 'monthly'],
      ['e2', 'goods', 'acrylic'],
      ['e3', 'goods', 'goods-other'],
      ['e4', 'billing', 'other'],
    ]);
  });

  it('returns copies that cannot mutate stored data', async () => {
    await api.restore(VALID_BACKUP);
    const first = await api.data();
    first.entries[0].name = '변조됨';
    first.entries.length = 0;
    const second = await api.data();
    expect(second.entries).toHaveLength(3);
    expect(second.entries[0].name).toBe('월정액');
  });

  it('sets and clears billing and goods monthly caps independently', async () => {
    await expect(api.setMonthlyCap('billing', 100_000)).resolves.toBe(100_000);
    await expect(api.setMonthlyCap('goods', 50_000)).resolves.toBe(50_000);
    expect(await api.data()).toMatchObject({ monthlyCap: 100_000, goodsMonthlyCap: 50_000 });

    await expect(api.setMonthlyCap('billing', null)).resolves.toBeNull();
    expect(await api.data()).toMatchObject({ monthlyCap: null, goodsMonthlyCap: 50_000 });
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
  it('validates section, type matching, name, amount, date, note, and monthlyCap', async () => {
    await expect(api.addEntry(entry({ section: 'invalid' as never }))).rejects.toThrow('지원하지 않는 분류입니다');
    await expect(api.addEntry(entry({ section: 'goods', type: 'originium' }))).rejects.toThrow('지원하지 않는 결제 유형입니다');
    await expect(api.addEntry(entry({ section: 'billing', type: 'acrylic' }))).rejects.toThrow('지원하지 않는 결제 유형입니다');
    await expect(api.addEntry(entry({ name: '   ' }))).rejects.toThrow('항목명을(를) 1~120자로 입력해 주세요');
    await expect(api.addEntry(entry({ amount: 0 }))).rejects.toThrow('금액은 1원부터 10억 원까지 입력해 주세요');
    await expect(api.addEntry(entry({ amount: 1_000_000_001 }))).rejects.toThrow('금액은 1원부터 10억 원까지 입력해 주세요');
    await expect(api.addEntry(entry({ amount: 12.5 }))).rejects.toThrow('금액은 1원부터 10억 원까지 입력해 주세요');
    await expect(api.addEntry(entry({ date: '1999-12-31' }))).rejects.toThrow('날짜는 2000-01-01부터 오늘까지 입력해 주세요');
    await expect(api.addEntry(entry({ date: '2026-06-03' }))).rejects.toThrow('날짜는 2000-01-01부터 오늘까지 입력해 주세요');
    await expect(api.addEntry(entry({ date: '2026-02-30' }))).rejects.toThrow('날짜는 2000-01-01부터 오늘까지 입력해 주세요');
    await expect(api.addEntry(entry({ note: '가'.repeat(81) }))).rejects.toThrow('메모는 80자 이하로 입력해 주세요');
    await expect(api.setMonthlyCap('goods', 0)).rejects.toThrow('월 한도는 1원부터 10억 원까지 입력해 주세요');
  });
});

describe('Endfield backup restore', () => {
  it('restores Endfield backup with both caps and sections, rejecting invalid formats', async () => {
    const restored = await api.restore(VALID_BACKUP);
    expect(restored.monthlyCap).toBe(150_000);
    expect(restored.goodsMonthlyCap).toBe(80_000);
    expect(restored.entries).toHaveLength(3);
    expect(restored.entries[2]).toMatchObject({ section: 'goods', type: 'acrylic', name: '관리자 아크릴 스탠드' });

    const exported = toBackup(restored);
    expect(exported.app).toBe(BACKUP_APP);
    expect(exported.goodsMonthlyCap).toBe(80_000);

    const before = storage.values.get(STORAGE_KEY);
    await expect(api.restore({ categories: [], records: [] })).rejects.toThrow('올바른 엔드필드 백업 파일이 아닙니다');
    expect(storage.values.get(STORAGE_KEY)).toBe(before);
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
