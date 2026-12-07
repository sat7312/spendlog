import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type TouchEvent as ReactTouchEvent } from 'react';
import {
  api,
  BILLING_TYPES,
  DEFAULT_BILLING_PRESETS,
  DEFAULT_GOODS_PRESETS,
  GOODS_TYPES,
  MAX_AMOUNT,
  MAX_NOTE_LENGTH,
  MAX_PRESET_NAME_LENGTH,
  MIN_DATE,
  seoulToday,
  SPEND_TYPES,
  toBackup,
  TRUCK_PRICE,
  type EndfieldData,
  type EntryInput,
  type QuickPreset,
  type SpendEntry,
  type SpendSection,
  type SpendType,
} from './api';

const CAP_PRESETS = [50_000, 100_000, 200_000, 300_000];
const emptyData: EndfieldData = {
  monthlyCap: null,
  goodsMonthlyCap: null,
  billingPresets: DEFAULT_BILLING_PRESETS.map(p => ({ ...p })),
  goodsPresets: DEFAULT_GOODS_PRESETS.map(p => ({ ...p })),
  entries: [],
};
const typeMeta = Object.fromEntries(SPEND_TYPES.map(t => [t.id, t])) as Record<SpendType, (typeof SPEND_TYPES)[number]>;

const won = (value: number) => value.toLocaleString('ko-KR');
const money = (value: number) => `${won(value)}원`;
const shortWon = (value: number) => value >= 10000
  ? `${(Math.round(value / 1000) / 10).toLocaleString('ko-KR')}만` : won(value);
const trucks = (value: number) => (value / TRUCK_PRICE).toFixed(1);
const monthKey = (date: string) => date.slice(0, 7);
const shiftMonth = (key: string, diff: number) => {
  const d = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + diff, 1));
  return d.toISOString().slice(0, 7);
};
const weekday = (date: string) => '일월화수목금토'[new Date(`${date}T00:00:00Z`).getUTCDay()];
const formatMonthHeading = (month: string) => `${Number(month.slice(0, 4))}년 ${Number(month.slice(5, 7))}월`;
const formatLogDate = (date: string, currentYear: number) => {
  const y = Number(date.slice(0, 4)), m = date.slice(5, 7), d = date.slice(8, 10);
  return y !== currentYear ? `${String(y).slice(2)}.${m}.${d}` : `${m}.${d}`;
};

const themeKey = 'spendlog_theme';
const periodPrefsKey = 'spendlog_period_prefs';
type PeriodPref = { monthFilter: string | null; lastMonthPick: string };
type PeriodPrefs = Record<SpendSection, PeriodPref>;

const savedTheme = (): 'light' | 'dark' => {
  try { return localStorage.getItem(themeKey) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
};
const isValidMonth = (value: unknown, maxMonth: string): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}$/.test(value) && value >= '2000-01' && value <= maxMonth;
function savedPeriodPrefs(): PeriodPrefs {
  const current = monthKey(seoulToday());
  const fallback = (): PeriodPref => ({ monthFilter: current, lastMonthPick: current });
  try {
    const raw = localStorage.getItem(periodPrefsKey);
    if (!raw) return { billing: fallback(), goods: fallback() };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { billing: fallback(), goods: fallback() };
    const parseOne = (item: unknown): PeriodPref => {
      if (!item || typeof item !== 'object') return fallback();
      const obj = item as Record<string, unknown>;
      const last = isValidMonth(obj.lastMonthPick, current) ? obj.lastMonthPick : current;
      const mf = obj.monthFilter === null ? null : (isValidMonth(obj.monthFilter, current) ? obj.monthFilter : last);
      return { monthFilter: mf, lastMonthPick: last };
    };
    const rec = parsed as Record<string, unknown>;
    return { billing: parseOne(rec.billing), goods: parseOne(rec.goods) };
  } catch {
    return { billing: fallback(), goods: fallback() };
  }
}
const errorMessage = (e: unknown, fallback: string) => e instanceof Error ? e.message : fallback;

function Icon({ name }: { name: string }) { return <i className={`ti ${name}`} aria-hidden="true" />; }

function formatNumericInput(
  event: ChangeEvent<HTMLInputElement>,
  apply: (value: number) => void,
) {
  const input = event.target;
  const raw = input.value;
  const caret = input.selectionStart ?? raw.length;
  const digitsBeforeCaret = raw.slice(0, caret).replace(/\D/g, '').length;
  const digits = raw.replace(/\D/g, '').slice(0, 12);
  const next = digits ? Number(digits) : 0;
  apply(next);
  const formatted = next ? won(next) : '';
  requestAnimationFrame(() => {
    if (document.activeElement !== input) return;
    let seen = 0;
    let pos = formatted.length;
    for (let i = 0; i < formatted.length; i++) {
      if (/\d/.test(formatted[i])) seen++;
      if (seen >= digitsBeforeCaret) { pos = digitsBeforeCaret === 0 ? 0 : i + 1; break; }
    }
    input.setSelectionRange(pos, pos);
  });
}

function MonthlyTrend({ entries, activeMonth, monthlyCap, onPick }: {
  entries: SpendEntry[];
  activeMonth: string | null;
  monthlyCap: number | null;
  onPick: (month: string | null) => void;
}) {
  const plotRef = useRef<HTMLDivElement>(null);
  const current = monthKey(seoulToday());
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(current, i - 11));
  const values = months.map(key => entries.filter(e => monthKey(e.date) === key).reduce((sum, e) => sum + e.amount, 0));
  const first = values.findIndex(v => v > 0);
  const start = Math.min(first < 0 ? 6 : first, 6);
  const shown = months.slice(start).map((key, i) => ({ key, value: values[start + i] ?? 0 }));
  const maxVal = Math.max(...shown.map(m => m.value), monthlyCap ?? 0, 1);
  const capLineRatio = monthlyCap && monthlyCap <= maxVal ? (monthlyCap / maxVal) * 0.82 : null;

  useEffect(() => {
    const plot = plotRef.current;
    if (!plot) return;
    const target = plot.querySelector<HTMLButtonElement>('.bar.current') ?? plot.querySelector<HTMLButtonElement>('.bar:last-child');
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else {
      plot.scrollLeft = plot.scrollWidth;
    }
  }, [activeMonth, shown.length]);

  return <div className="bars-wrap">
    <div className="bars-plot" ref={plotRef}>
      {capLineRatio !== null && (
        <span className="bars-cap-line" style={{ bottom: `calc(24px + var(--bar-stage-h) * ${capLineRatio})` }} aria-hidden="true">
          <span>한도 {shortWon(monthlyCap!)}</span>
        </span>
      )}
      {shown.map(({ key, value }) => {
        const isSelected = activeMonth === key;
        const isCurrent = key === current;
        const isOverCap = monthlyCap !== null && value > monthlyCap;
        return <button
          key={key}
          type="button"
          className={`bar ${isSelected ? 'current' : ''} ${isCurrent && !activeMonth ? 'this-month' : ''} ${value === 0 ? 'empty' : ''} ${isOverCap ? 'over-cap' : ''}`}
          aria-pressed={isSelected}
          aria-label={`${Number(key.slice(0, 4))}년 ${Number(key.slice(5, 7))}월 ${money(value)}`}
          onClick={() => onPick(isSelected ? null : key)}
        >
          <span className="bar-stage">
            {value > 0 && <span className="bar-value">{shortWon(value)}</span>}
            <span className="bar-fill" style={value ? { height: `${Math.max(4, (value / maxVal) * 82)}%` } : undefined} />
          </span>
          <span className="bar-label">{key.slice(5, 7) === '01' ? `${key.slice(2, 4)}년 ` : ''}{Number(key.slice(5, 7))}월</span>
        </button>;
      })}
    </div>
  </div>;
}

export default function App() {
  const [data, setData] = useState<EndfieldData>(emptyData);
  const [section, setSection] = useState<SpendSection>('billing');
  const [theme, setTheme] = useState<'light' | 'dark'>(savedTheme);
  const [menuOpen, setMenuOpen] = useState(false);
  const [modal, setModal] = useState<'entry' | 'cap' | 'presets' | null>(null);
  const [editing, setEditing] = useState<SpendEntry | null>(null);
  const [form, setForm] = useState<EntryInput>({ section: 'billing', type: 'pack', name: '', amount: 0, date: seoulToday(), note: '' });
  const [editingPreset, setEditingPreset] = useState<QuickPreset | null>(null);
  const [presetForm, setPresetForm] = useState<{ type: SpendType; name: string; amount: number }>({ type: 'pack', name: '', amount: 0 });
  const [dragPresetId, setDragPresetId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const presetNameRef = useRef<HTMLInputElement>(null);
  const [capInput, setCapInput] = useState(0);
  const [periodPrefs, setPeriodPrefs] = useState<PeriodPrefs>(savedPeriodPrefs);
  const [typeFilter, setTypeFilter] = useState<SpendType | 'all'>('all');
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');

  const locked = busy || loadError !== '';
  const toastTimer = useRef<number | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const backupFileRef = useRef<HTMLInputElement>(null);

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => { setToast(''); toastTimer.current = null; }, 2800);
  };

  const load = async () => {
    const next = await api.data();
    setData(next);
  };

  useEffect(() => {
    load().catch(e => setLoadError(`데이터를 불러오지 못했습니다. (${errorMessage(e, '요청에 실패했습니다')})`));
    return () => { if (toastTimer.current !== null) window.clearTimeout(toastTimer.current); };
  }, []);

  useEffect(() => {
    if (modal !== 'presets') resetPresetForm(section);
  }, [modal, section]);

  useEffect(() => {
    document.body.dataset.theme = theme;
    try { localStorage.setItem(themeKey, theme); } catch { /* 현재 화면 테마만 유지 */ }
  }, [theme]);

  useEffect(() => {
    try { localStorage.setItem(periodPrefsKey, JSON.stringify(periodPrefs)); } catch { /* 현재 화면 상태만 유지 */ }
  }, [periodPrefs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setModal(null); setError(''); setMenuOpen(false); } };
    const onClick = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onClick); };
  }, []);

  const run = async (action: () => Promise<unknown>, successToast?: string) => {
    if (locked) return false;
    setBusy(true); setError('');
    try { await action(); }
    catch (e) { setError(errorMessage(e, '요청에 실패했습니다')); setBusy(false); return false; }
    try {
      await load();
      if (successToast) showToast(successToast);
    }
    catch (e) {
      setLoadError(`변경 사항은 반영되었지만 목록을 새로 불러오지 못했습니다. (${errorMessage(e, '요청에 실패했습니다')})`);
      setModal(null);
    }
    finally { setBusy(false); }
    return true;
  };

  const reload = async () => {
    if (busy) return;
    setBusy(true);
    try { await load(); setLoadError(''); }
    catch (e) { setLoadError(`데이터를 불러오지 못했습니다. (${errorMessage(e, '요청에 실패했습니다')})`); }
    finally { setBusy(false); }
  };

  const isGoods = section === 'goods';
  const activeTypes = isGoods ? GOODS_TYPES : BILLING_TYPES;
  const activeCap = isGoods ? data.goodsMonthlyCap : data.monthlyCap;
  const activePresets: QuickPreset[] = isGoods ? data.goodsPresets : data.billingPresets;

  const now = seoulToday();
  const currentYear = Number(now.slice(0, 4));
  const thisMonth = monthKey(now);
  const lastMonth = shiftMonth(thisMonth, -1);

  // 각 섹션별 누적 합계 (합치지 않고 완전히 분리해 결산합니다)
  const billingTotal = data.entries.filter(e => e.section === 'billing').reduce((sum, e) => sum + e.amount, 0);
  const goodsTotal = data.entries.filter(e => e.section === 'goods').reduce((sum, e) => sum + e.amount, 0);

  // 현재 탭(과금 또는 굿즈)에 속한 기록만 정렬해 결산합니다.
  const sectionEntries = data.entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.section === section)
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date) || b.index - a.index)
    .map(({ entry }) => entry);

  const totalAmount = sectionEntries.reduce((sum, e) => sum + e.amount, 0);
  const thisMonthEntries = sectionEntries.filter(e => monthKey(e.date) === thisMonth);
  const thisMonthTotal = thisMonthEntries.reduce((sum, e) => sum + e.amount, 0);
  const lastMonthTotal = sectionEntries.filter(e => monthKey(e.date) === lastMonth).reduce((sum, e) => sum + e.amount, 0);
  const monthDiff = thisMonthTotal - lastMonthTotal;
  const diffText = monthDiff === 0 ? '지난달과 같아요' : `지난달보다 ${money(Math.abs(monthDiff))} ${monthDiff > 0 ? '더' : '덜'}`;

  const recentMonths = Array.from({ length: 6 }, (_, i) => shiftMonth(thisMonth, -i));
  const recentAverage = Math.round(
    sectionEntries.filter(e => recentMonths.includes(monthKey(e.date))).reduce((sum, e) => sum + e.amount, 0) / 6,
  );

  const { monthFilter, lastMonthPick } = periodPrefs[section];

  const capRatio = activeCap ? thisMonthTotal / activeCap : 0;
  const capPct = activeCap ? Math.round(capRatio * 100) : 0;
  const capOver = activeCap !== null && thisMonthTotal > activeCap;
  const capWarn = activeCap !== null && !capOver && capRatio >= 0.8;

  const typeBreakdown = activeTypes.map(t => {
    const amount = sectionEntries.filter(e => e.type === t.id).reduce((sum, e) => sum + e.amount, 0);
    return { ...t, amount, pct: totalAmount > 0 ? Math.round((amount / totalAmount) * 100) : 0 };
  });
  const topBreakdown = [...typeBreakdown].sort((a, b) => b.amount - a.amount)[0];

  const trimmedQuery = query.trim();
  const isSearching = trimmedQuery !== '';
  const latestEntryMonth = sectionEntries[0] ? monthKey(sectionEntries[0].date) : null;
  const activeYear = monthFilter ? Number(monthFilter.slice(0, 4)) : currentYear;
  const yearMonthTotals: Record<string, number> = {};
  if (monthFilter !== null) {
    for (const entry of sectionEntries) {
      if (Number(entry.date.slice(0, 4)) === activeYear) {
        const key = monthKey(entry.date);
        yearMonthTotals[key] = (yearMonthTotals[key] ?? 0) + entry.amount;
      }
    }
  }

  const setSectionMonth = (target: SpendSection, next: string | null) => {
    setPeriodPrefs(prev => ({
      ...prev,
      [target]: {
        monthFilter: next,
        lastMonthPick: next ?? prev[target].lastMonthPick,
      },
    }));
  };

  const selectMonth = (month: string) => setSectionMonth(section, month);
  const pickMonth = (month: string | null) => setSectionMonth(section, month);

  const shiftYear = (diff: number) => {
    if (!monthFilter) return;
    const nextYear = activeYear + diff;
    if (nextYear < 2000 || nextYear > currentYear) return;
    const latestInYear = sectionEntries.find(e => Number(e.date.slice(0, 4)) === nextYear);
    if (latestInYear) {
      selectMonth(monthKey(latestInYear.date));
      return;
    }
    const sameMonth = `${nextYear}-${monthFilter.slice(5, 7)}`;
    selectMonth(sameMonth > thisMonth ? thisMonth : sameMonth);
  };
  const filteredEntries = sectionEntries.filter(e => {
    if (!isSearching && monthFilter && monthKey(e.date) !== monthFilter) return false;
    if (typeFilter !== 'all' && e.type !== typeFilter) return false;
    if (isSearching) {
      const q = trimmedQuery.toLowerCase();
      return e.name.toLowerCase().includes(q) || (e.note?.toLowerCase().includes(q) ?? false);
    }
    return true;
  });
  const filteredTotal = filteredEntries.reduce((sum, e) => sum + e.amount, 0);
  const hasActiveFilter = typeFilter !== 'all' || isSearching;
  const showMonthGroups = monthFilter === null || isSearching;
  const groupedByMonth = (() => {
    if (!showMonthGroups) return [];
    const map = new Map<string, SpendEntry[]>();
    for (const entry of filteredEntries) {
      const key = monthKey(entry.date);
      const list = map.get(key);
      if (list) list.push(entry);
      else map.set(key, [entry]);
    }
    return [...map.entries()].map(([month, entries]) => ({
      month,
      entries,
      total: entries.reduce((sum, e) => sum + e.amount, 0),
    }));
  })();

  const switchSection = (next: SpendSection) => {
    if (next === section) return;
    setSection(next);
    setTypeFilter('all');
  };

  const closeModal = () => { setModal(null); setError(''); };

  function openEntry(entry: SpendEntry | null = null, preset?: { section: SpendSection; type: SpendType; name: string; amount: number }) {
    setError('');
    setEditing(entry);
    if (entry) {
      setForm({ section: entry.section, type: entry.type, name: entry.name, amount: entry.amount, date: entry.date, note: entry.note ?? '' });
    } else if (preset) {
      setForm({ section: preset.section, type: preset.type, name: preset.name, amount: preset.amount, date: now, note: '' });
    } else {
      const defaultType: SpendType = typeFilter !== 'all'
        ? typeFilter
        : (section === 'goods' ? 'acrylic' : 'pack');
      setForm({ section, type: defaultType, name: '', amount: 0, date: now, note: '' });
    }
    setModal('entry');
  }

  function changeFormSection(nextSection: SpendSection) {
    setForm(prev => {
      if (prev.section === nextSection) return prev;
      const nextTypes = nextSection === 'goods' ? GOODS_TYPES : BILLING_TYPES;
      const valid = nextTypes.some(t => t.id === prev.type);
      return {
        ...prev,
        section: nextSection,
        type: valid ? prev.type : (nextSection === 'goods' ? 'acrylic' : 'pack'),
      };
    });
  }

  function openCapModal() {
    setError('');
    setCapInput(activeCap ?? 100_000);
    setModal('cap');
  }

  function resetPresetForm(target: SpendSection = section) {
    setEditingPreset(null);
    setPresetForm({ type: target === 'goods' ? 'acrylic' : 'pack', name: '', amount: 0 });
  }

  function openPresetsModal() {
    setError('');
    resetPresetForm(section);
    setModal('presets');
  }

  function startEditPreset(preset: QuickPreset) {
    setError('');
    setEditingPreset(preset);
    setPresetForm({ type: preset.type, name: preset.name, amount: preset.amount ?? 0 });
    setTimeout(() => presetNameRef.current?.focus(), 0);
  }

  async function savePreset(event: FormEvent) {
    event.preventDefault();
    const trimmed = presetForm.name.trim();
    if (!trimmed) { setError('빠른 기록 이름을 입력해 주세요'); return; }
    if (presetForm.amount > MAX_AMOUNT) { setError('금액은 1원부터 10억 원까지 입력해 주세요'); return; }
    const payload = presetForm.amount > 0
      ? { type: presetForm.type, name: trimmed, amount: presetForm.amount }
      : { type: presetForm.type, name: trimmed };
    if (editingPreset) {
      const target = editingPreset;
      if (await run(() => api.updatePreset(section, target.id, payload), '빠른 기록을 수정했어요')) resetPresetForm(section);
      return;
    }
    if (await run(() => api.addPreset(section, payload), '빠른 기록을 추가했어요')) resetPresetForm(section);
  }

  async function deletePreset(preset: QuickPreset) {
    if (!window.confirm(`‘${preset.name}’ 빠른 기록 버튼을 삭제하시겠습니까?`)) return;
    if (await run(() => api.deletePreset(section, preset.id), '빠른 기록을 삭제했어요') && editingPreset?.id === preset.id) {
      resetPresetForm(section);
    }
  }

  async function movePreset(fromId: string, toId: string) {
    if (locked || fromId === toId) return;
    const ids = activePresets.map(p => p.id);
    const fromIdx = ids.indexOf(fromId);
    const toIdx = ids.indexOf(toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const nextIds = [...ids];
    const [moved] = nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, moved);
    await run(() => api.reorderPresets(section, nextIds));
  }

  function onPresetDragStart(id: string, event: DragEvent) {
    if (locked) { event.preventDefault(); return; }
    setDragPresetId(id);
    setDragOverId(null);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      try { event.dataTransfer.setData('text/plain', id); } catch { /* 일부 환경 무시 */ }
    }
  }

  function onPresetDragOver(id: string, event: DragEvent) {
    if (locked) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    if (dragPresetId !== id && dragOverId !== id) setDragOverId(id);
  }

  function onPresetDrop(targetId: string, event: DragEvent) {
    event.preventDefault();
    const sourceId = dragPresetId || event.dataTransfer?.getData('text/plain') || '';
    setDragPresetId(null);
    setDragOverId(null);
    if (sourceId && sourceId !== targetId) void movePreset(sourceId, targetId);
  }

  function onPresetDragEnd() {
    setDragPresetId(null);
    setDragOverId(null);
  }

  function onPresetTouchStart(id: string) {
    if (locked) return;
    setDragPresetId(id);
    setDragOverId(id);
  }

  function onPresetTouchMove(event: ReactTouchEvent) {
    if (!dragPresetId || event.touches.length === 0) return;
    const touch = event.touches[0];
    const hit = typeof document.elementFromPoint === 'function'
      ? document.elementFromPoint(touch.clientX, touch.clientY)
      : null;
    const target = hit?.closest<HTMLElement>('[data-preset-id]')?.dataset.presetId ?? null;
    if (target && target !== dragOverId) setDragOverId(target);
  }

  function onPresetTouchEnd() {
    const sourceId = dragPresetId;
    const targetId = dragOverId;
    setDragPresetId(null);
    setDragOverId(null);
    if (sourceId && targetId && sourceId !== targetId) void movePreset(sourceId, targetId);
  }

  function onPresetHandleKeyDown(id: string, event: ReactKeyboardEvent) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const idx = activePresets.findIndex(p => p.id === id);
    if (idx < 0) return;
    const nextIdx = event.key === 'ArrowUp' ? idx - 1 : idx + 1;
    if (nextIdx < 0 || nextIdx >= activePresets.length) return;
    event.preventDefault();
    void movePreset(id, activePresets[nextIdx].id);
  }

  async function saveEntry(event: FormEvent) {
    event.preventDefault();
    if (!form.name.trim() || !Number.isSafeInteger(form.amount) || form.amount <= 0 || !form.date) {
      setError('항목명, 0원보다 큰 정수 금액, 날짜를 입력해 주세요'); return;
    }
    if (form.amount > MAX_AMOUNT) {
      setError('금액은 1원부터 10억 원까지 입력해 주세요'); return;
    }
    const payload: EntryInput = {
      section: form.section,
      type: form.type,
      name: form.name.trim(),
      amount: form.amount,
      date: form.date,
      note: form.note?.trim() || undefined,
    };
    const movedSection = payload.section !== section;
    const targetSectionLabel = payload.section === 'goods' ? '굿즈' : '과금';
    const toastMsg = editing
      ? (movedSection ? `‘${targetSectionLabel}’ 탭으로 이동했어요` : '기록을 수정했어요')
      : (payload.section === 'goods' ? '굿즈 기록을 추가했어요' : '결제 기록을 추가했어요');
    if (await run(() => editing ? api.updateEntry(editing.id, payload) : api.addEntry(payload), toastMsg)) {
      if (movedSection) { setSection(payload.section); setTypeFilter('all'); }
      const targetPref = periodPrefs[payload.section];
      if (targetPref.monthFilter && targetPref.monthFilter !== monthKey(payload.date)) {
        setSectionMonth(payload.section, monthKey(payload.date));
      }
      if (!movedSection && typeFilter !== 'all' && typeFilter !== payload.type) setTypeFilter('all');
      if (trimmedQuery && !`${payload.name} ${payload.note ?? ''}`.toLowerCase().includes(trimmedQuery.toLowerCase())) {
        setQuery('');
      }
      closeModal();
    }
  }

  async function deleteEntry(entry: SpendEntry) {
    if (!window.confirm('이 기록을 삭제하시겠습니까?')) return;
    if (await run(() => api.deleteEntry(entry.id), '기록을 삭제했어요')) closeModal();
  }

  async function saveCap(event: FormEvent) {
    event.preventDefault();
    if (!Number.isSafeInteger(capInput) || capInput <= 0 || capInput > MAX_AMOUNT) {
      setError('월 한도는 1원부터 10억 원까지 입력해 주세요'); return;
    }
    const label = isGoods ? '월 굿즈 한도' : '월 과금 한도';
    if (await run(() => api.setMonthlyCap(section, capInput), `${label}를 ${money(capInput)}으로 설정했어요`)) closeModal();
  }

  async function clearCap() {
    const label = isGoods ? '월 굿즈 한도' : '월 과금 한도';
    if (await run(() => api.setMonthlyCap(section, null), `${label}를 해제했어요`)) closeModal();
  }

  function exportBackup() {
    const blob = new Blob([JSON.stringify(toBackup(data), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `endfield_spendlog_${seoulToday().replaceAll('-', '')}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function restoreBackup(file?: File) {
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!window.confirm('현재 기록이 선택한 엔드필드 백업 파일로 교체됩니다. 계속하시겠습니까?')) return;
      if (await run(() => api.restore(parsed), '엔드필드 백업을 복원했어요')) setModal(null);
    } catch (e) { setError(e instanceof Error ? e.message : '파일을 읽지 못했습니다'); }
    finally { if (backupFileRef.current) backupFileRef.current.value = ''; }
  }

  const menuAction = (action: () => void) => () => { setMenuOpen(false); action(); };
  const resetFilters = () => { setTypeFilter('all'); setQuery(''); };

  const renderLogRow = (entry: SpendEntry) => {
    const meta = typeMeta[entry.type];
    return <li key={entry.id}>
      <button type="button" className="log-row" onClick={() => openEntry(entry)} aria-label={`${entry.name} 수정`}>
        <span className="log-date">
          <span className="log-day">{formatLogDate(entry.date, currentYear)}</span>
          <span className="log-week">{weekday(entry.date)}</span>
        </span>
        <span className={`type-badge type-tag-${entry.type}`}>{meta.label}</span>
        <span className="log-main">
          <span className="log-name">{entry.name}</span>
          {entry.note && <span className="log-note">#{entry.note}</span>}
        </span>
        <span className="log-amount">{money(entry.amount)}</span>
      </button>
    </li>;
  };

  const formTypes = form.section === 'goods' ? GOODS_TYPES : BILLING_TYPES;
  const isFormGoods = form.section === 'goods';

  return <div id="app">
    <header className="topbar">
      <div className="topbar-row">
        <div className="wordmark">
          <span className="wordmark-mark" aria-hidden="true" />
          <span className="wordmark-brand">ENDFIELD</span>
          <span className="wordmark-sep" aria-hidden="true">//</span>
          <span className="wordmark-sub">{isGoods ? 'GOODS LOG' : 'BILLING TERMINAL'}</span>
        </div>
        <div className="topbar-tools">
          <button className="btn btn-primary topbar-add" onClick={() => openEntry()} disabled={locked}>
            <Icon name="ti-plus" />{isGoods ? '굿즈 기록' : '결제 기록'}
          </button>
          <button className="icon-btn" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            aria-label={theme === 'light' ? '다크 모드로 전환' : '라이트 모드로 전환'}>
            <Icon name={theme === 'light' ? 'ti-moon' : 'ti-sun'} />
          </button>
          <div className="menu" ref={menuRef}>
            <button className="icon-btn" onClick={() => setMenuOpen(v => !v)} aria-label="메뉴"
              aria-haspopup="menu" aria-expanded={menuOpen}><Icon name="ti-menu-2" /></button>
            {menuOpen && <div className="menu-panel" role="menu">
              <button role="menuitem" onClick={menuAction(openCapModal)} disabled={locked}>
                <Icon name="ti-gauge" />{isGoods ? '월 굿즈 한도 설정' : '월 과금 한도 설정'}
              </button>
              <button role="menuitem" onClick={menuAction(exportBackup)} disabled={loadError !== ''}><Icon name="ti-download" />데이터 백업</button>
              <button role="menuitem" onClick={menuAction(() => backupFileRef.current?.click())} disabled={locked}><Icon name="ti-upload" />데이터 복원</button>
            </div>}
          </div>
          <input ref={backupFileRef} type="file" accept=".json,application/json" hidden onChange={e => void restoreBackup(e.target.files?.[0])} />
        </div>
      </div>

      <nav className="sector-bar" aria-label="지출 분류">
        <div className="sector-tabs">
          <button
            type="button"
            className={`sector-tab ${section === 'billing' ? 'active' : ''}`}
            aria-current={section === 'billing' ? 'page' : undefined}
            onClick={() => switchSection('billing')}
          >
            <span className="sector-code" aria-hidden="true">01</span>
            <span className="sector-label">과금</span>
            <span className="sector-sum">{money(billingTotal)}</span>
          </button>
          <button
            type="button"
            className={`sector-tab ${section === 'goods' ? 'active' : ''}`}
            aria-current={section === 'goods' ? 'page' : undefined}
            onClick={() => switchSection('goods')}
          >
            <span className="sector-code" aria-hidden="true">02</span>
            <span className="sector-label">굿즈</span>
            <span className="sector-sum">{money(goodsTotal)}</span>
          </button>
        </div>
      </nav>
    </header>

    <main id="main">
      {loadError && <div className="error-banner" role="alert">{loadError}
        <button className="error-action" onClick={() => void reload()} disabled={busy}>다시 불러오기</button></div>}
      {!modal && error && <div className="error-banner" role="alert">{error}
        <button type="button" onClick={() => setError('')} aria-label="오류 닫기">×</button></div>}

      <div className="console-grid">
        {/* 좌측 상단: 섹션별 독립 결산 요약 + 한도 게이지 + 유형 분포 */}
        <section className="panel hero-panel" aria-label={isGoods ? '굿즈 결산 요약' : '과금 결산 요약'}>
          <div className="panel-head">
            <div>
              <span className="kicker" aria-hidden="true">
                {isGoods ? 'AIC MERCH // GOODS SETTLEMENT' : 'AIC BILLING // TOTAL EXPENDITURE'}
              </span>
              <h1 className="panel-title">{isGoods ? '엔드필드 누적 굿즈' : '엔드필드 누적 과금'}</h1>
            </div>
            {isGoods ? (
              <span className="truck-badge">GOODS · {sectionEntries.length}건</span>
            ) : (
              <span className="truck-badge" aria-label={`1트럭 93,000원 기준 약 ${trucks(totalAmount)}트럭`}>
                ≈ {trucks(totalAmount)} 트럭
              </span>
            )}
          </div>

          <p className="hero-total">
            <span className="hero-num">{won(totalAmount)}</span>
            <span className="hero-unit">원</span>
          </p>

          <dl className="stats">
            <div>
              <dt>이번 달</dt>
              <dd>{money(thisMonthTotal)}</dd>
              <span className="stat-note">{diffText}</span>
            </div>
            <div>
              <dt>월 평균</dt>
              <dd>{money(recentAverage)}</dd>
              <span className="stat-note">최근 6개월</span>
            </div>
            <div>
              <dt>{isGoods ? '구매 횟수' : '결제 횟수'}</dt>
              <dd>{sectionEntries.length}회</dd>
              <span className="stat-note">이번 달 {thisMonthEntries.length}회</span>
            </div>
          </dl>

          <div className={`cap-block ${capOver ? 'over' : capWarn ? 'warn' : ''}`}>
            <div className="cap-head">
              <span className="cap-label">
                {isGoods ? '이번 달 굿즈 한도' : '이번 달 한도'}
                {capOver && <span className="cap-alert">초과</span>}
              </span>
              <span className="cap-value">
                {activeCap ? `${money(thisMonthTotal)} / ${money(activeCap)} (${capPct}%)` : '미설정'}
              </span>
              <button type="button" className="link-btn" onClick={openCapModal} disabled={locked}>
                {activeCap ? '변경' : '한도 설정'}
              </button>
            </div>
            {activeCap !== null && (
              <div className="cap-track" aria-hidden="true">
                <span className="cap-fill" style={{ width: `${Math.min(100, capRatio * 100)}%` }} />
              </div>
            )}
          </div>

          <div className="breakdown" aria-label={isGoods ? '굿즈 유형 비중' : '결제 유형 비중'}>
            <div className="breakdown-track" aria-hidden="true">
              {totalAmount === 0
                ? <span className="breakdown-empty" />
                : typeBreakdown.filter(t => t.amount > 0).map(t => (
                  <span key={t.id} className={`breakdown-seg type-bg-${t.id}`} style={{ width: `${(t.amount / totalAmount) * 100}%` }} />
                ))}
            </div>
            <div className="breakdown-legend">
              {typeBreakdown.map(t => (
                <button
                  key={t.id}
                  type="button"
                  className={`legend-chip ${typeFilter === t.id ? 'active' : ''} ${t.amount === 0 ? 'zero' : ''}`}
                  aria-pressed={typeFilter === t.id}
                  onClick={() => setTypeFilter(prev => prev === t.id ? 'all' : t.id)}
                >
                  <span className={`legend-dot type-bg-${t.id}`} aria-hidden="true" />
                  <span className="legend-name">{t.label}</span>
                  <span className="legend-val">{t.amount > 0 ? `${t.pct}%` : '0%'}</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* 우측 상단: 섹션별 빠른 기록 패널 */}
        {isGoods ? (
          <section className="panel quick-panel" aria-label="굿즈 현황 및 빠른 기록">
            <div className="panel-head compact">
              <div>
                <span className="kicker" aria-hidden="true">MONTHLY GOODS // {thisMonth}</span>
                <h2 className="panel-title">이번 달 굿즈 현황</h2>
              </div>
            </div>

            <div className="routine-grid">
              <div className={`routine-card ${thisMonthEntries.length > 0 ? 'done' : ''}`}>
                <div className="routine-top">
                  <span className="routine-name"><Icon name="ti-sparkles" />이번 달 구매</span>
                  <span className="routine-status">{thisMonthEntries.length}건</span>
                </div>
                <div className="routine-bottom">
                  <span className="routine-price">{money(thisMonthTotal)}</span>
                </div>
              </div>

              <div className="routine-card">
                <div className="routine-top">
                  <span className="routine-name"><Icon name="ti-trophy" />최다 지출 유형</span>
                  <span className="routine-status">{topBreakdown && topBreakdown.amount > 0 ? `${topBreakdown.pct}%` : '-'}</span>
                </div>
                <div className="routine-bottom">
                  <span className="routine-price">{topBreakdown && topBreakdown.amount > 0 ? topBreakdown.label : '기록 없음'}</span>
                </div>
              </div>
            </div>

            <div className="store-section">
              <div className="panel-head compact">
                <h2 className="panel-subtitle">굿즈 빠른 기록</h2>
                <button type="button" className="link-btn" onClick={openPresetsModal} disabled={locked}>편집</button>
              </div>
              <div className="store-grid">
                {data.goodsPresets.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    data-preset-id={item.id}
                    draggable={!locked}
                    className={`store-btn ${dragPresetId === item.id ? 'dragging' : ''} ${dragOverId === item.id ? 'drag-over' : ''}`}
                    disabled={locked}
                    onDragStart={e => onPresetDragStart(item.id, e)}
                    onDragOver={e => onPresetDragOver(item.id, e)}
                    onDrop={e => onPresetDrop(item.id, e)}
                    onDragEnd={onPresetDragEnd}
                    onClick={() => openEntry(null, { section: 'goods', type: item.type, name: item.name, amount: item.amount ?? 0 })}
                  >
                    <span className="store-top">
                      <span className={`type-badge store-badge type-tag-${item.type}`}>{typeMeta[item.type].label}</span>
                      {item.amount ? <span className="store-price">{money(item.amount)}</span> : <Icon name={typeMeta[item.type].icon} />}
                    </span>
                    <span className="store-name">{item.name}</span>
                  </button>
                ))}
                <button type="button" className="store-btn custom" disabled={locked} onClick={() => openEntry()}>
                  <span className="store-top">
                    <span className="type-badge store-badge type-tag-other">직접 입력</span>
                    <Icon name="ti-plus" />
                  </span>
                  <span className="store-name">직접 금액 입력</span>
                </button>
              </div>
            </div>
          </section>
        ) : (
          <section className="panel quick-panel" aria-label="상점 빠른 기록">
            <div className="panel-head compact">
              <div>
                <span className="kicker" aria-hidden="true">QUICK STORE // BILLING</span>
                <h2 className="panel-title">빠른 기록</h2>
              </div>
              <button type="button" className="link-btn" onClick={openPresetsModal} disabled={locked}>편집</button>
            </div>
            <div className="store-grid">
              {data.billingPresets.map(item => (
                <button
                  key={item.id}
                  type="button"
                  data-preset-id={item.id}
                  draggable={!locked}
                  className={`store-btn ${dragPresetId === item.id ? 'dragging' : ''} ${dragOverId === item.id ? 'drag-over' : ''}`}
                  disabled={locked}
                  onDragStart={e => onPresetDragStart(item.id, e)}
                  onDragOver={e => onPresetDragOver(item.id, e)}
                  onDrop={e => onPresetDrop(item.id, e)}
                  onDragEnd={onPresetDragEnd}
                  onClick={() => openEntry(null, { section: 'billing', type: item.type, name: item.name, amount: item.amount ?? 0 })}
                >
                  <span className="store-top">
                    <span className={`type-badge store-badge type-tag-${item.type}`}>{typeMeta[item.type].label}</span>
                    {item.amount ? <span className="store-price">{money(item.amount)}</span> : <Icon name={typeMeta[item.type].icon} />}
                  </span>
                  <span className="store-name">{item.name}</span>
                </button>
              ))}
              <button type="button" className="store-btn custom" disabled={locked} onClick={() => openEntry()}>
                <span className="store-top">
                  <span className="type-badge store-badge type-tag-other">직접 입력</span>
                  <Icon name="ti-plus" />
                </span>
                <span className="store-name">직접 금액 입력</span>
              </button>
            </div>
          </section>
        )}

        {/* 좌측 하단: 월별 추이 (섹션별 분리) */}
        <section className="panel trend-panel" aria-label={isGoods ? '월별 굿즈 추이' : '월별 과금 추이'}>
          <div className="panel-head compact">
            <div>
              <span className="kicker" aria-hidden="true">MONTHLY TREND</span>
              <h2 className="panel-title">{isGoods ? '월별 굿즈 추이' : '월별 과금 추이'}</h2>
            </div>
            {monthFilter
              ? <button type="button" className="link-btn" onClick={() => pickMonth(null)}>전체 기간 보기</button>
              : <span className="panel-hint">막대를 눌러 월별 필터</span>}
          </div>
          <MonthlyTrend entries={sectionEntries} activeMonth={monthFilter} monthlyCap={activeCap} onPick={pickMonth} />
        </section>

        {/* 우측 하단: 섹션별 기록 로그 */}
        <section className="panel log-panel" aria-label={isGoods ? '굿즈 구매 로그' : '결제 로그'}>
          <div className="panel-head compact">
            <div className="log-title-wrap">
              <span className="kicker" aria-hidden="true">{isGoods ? 'GOODS ACQUISITION' : 'ACQUISITION FEED'}</span>
              <div className="log-title-row">
                <h2 className="panel-title">{isGoods ? '굿즈 구매 로그' : '결제 로그'}</h2>
                <span className="log-scope">
                  {isSearching ? '전체 기간 검색' : (monthFilter ? formatMonthHeading(monthFilter) : '전체 기간')}
                  {' · '}
                  {filteredEntries.length}건
                </span>
              </div>
            </div>
            <div className="log-head-right">
              {hasActiveFilter && <button type="button" className="link-btn" onClick={resetFilters}>필터 초기화</button>}
              <span className="log-total">{money(filteredTotal)}</span>
            </div>
          </div>

          <div className="period-controls" aria-label="기간 선택">
            <div className="period-head">
              <div className="period-tabs" role="group" aria-label="조회 기준">
                <button
                  type="button"
                  className={`period-tab ${monthFilter !== null ? 'active' : ''}`}
                  aria-pressed={monthFilter !== null}
                  onClick={() => pickMonth(lastMonthPick)}
                >
                  월별
                </button>
                <button
                  type="button"
                  className={`period-tab ${monthFilter === null ? 'active' : ''}`}
                  aria-pressed={monthFilter === null}
                  onClick={() => pickMonth(null)}
                >
                  전체 기간
                </button>
              </div>

              {monthFilter !== null && (
                <div className="year-stepper">
                  <button
                    type="button"
                    className="icon-btn month-step-btn"
                    aria-label="이전 연도"
                    disabled={activeYear <= 2000}
                    onClick={() => shiftYear(-1)}
                  >
                    <Icon name="ti-chevron-left" />
                  </button>
                  <span className="year-current">{activeYear}년</span>
                  <button
                    type="button"
                    className="icon-btn month-step-btn"
                    aria-label="다음 연도"
                    disabled={activeYear >= currentYear}
                    onClick={() => shiftYear(1)}
                  >
                    <Icon name="ti-chevron-right" />
                  </button>
                </div>
              )}
            </div>

            {monthFilter !== null && (
              <div className="month-grid" role="group" aria-label={`${activeYear}년 월 선택`}>
                {Array.from({ length: 12 }, (_, idx) => {
                  const mon = idx + 1;
                  const key = `${activeYear}-${String(mon).padStart(2, '0')}`;
                  const amt = yearMonthTotals[key] ?? 0;
                  const isFuture = key > thisMonth;
                  const isSelected = monthFilter === key;
                  const isNow = key === thisMonth;
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`month-cell ${isSelected ? 'active' : ''} ${amt > 0 ? 'has-data' : ''} ${isNow ? 'is-now' : ''}`}
                      disabled={isFuture}
                      aria-pressed={isSelected}
                      aria-label={`${activeYear}년 ${mon}월${amt > 0 ? ` ${money(amt)}` : ''}`}
                      onClick={() => selectMonth(key)}
                    >
                      <span className="month-cell-num">{mon}월</span>
                      <span className="month-cell-amt">{amt > 0 ? shortWon(amt) : '-'}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="log-toolbar">
            <div className="type-pills" role="group" aria-label={isGoods ? '굿즈 유형 필터' : '결제 유형 필터'}>
              <button type="button" className={`type-pill ${typeFilter === 'all' ? 'active' : ''}`}
                aria-pressed={typeFilter === 'all'} onClick={() => setTypeFilter('all')}>전체</button>
              {activeTypes.map(t => (
                <button key={t.id} type="button" className={`type-pill ${typeFilter === t.id ? 'active' : ''}`}
                  aria-pressed={typeFilter === t.id} onClick={() => setTypeFilter(t.id)}>{t.label}</button>
              ))}
            </div>
            <div className="log-search">
              <Icon name="ti-search" />
              <input type="search" value={query} onChange={e => setQuery(e.target.value)}
                placeholder={isGoods ? '굿즈명·구매처 메모 검색' : '항목명·픽업 메모 검색'}
                aria-label={isGoods ? '굿즈명·구매처 메모 검색' : '항목명·픽업 메모 검색'} />
              {query && <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="검색어 지우기">×</button>}
            </div>
          </div>

          {filteredEntries.length === 0 ? (
            <div className="empty-log">
              <p>
                {hasActiveFilter
                  ? '조건에 맞는 기록이 없어요.'
                  : (monthFilter && sectionEntries.length > 0
                    ? `${formatMonthHeading(monthFilter)}에는 ${isGoods ? '굿즈 구매' : '결제'} 기록이 없어요.`
                    : (isGoods
                      ? '아직 굿즈 구매 기록이 없어요. 위 빠른 기록 버튼으로 첫 굿즈를 적어 보세요.'
                      : '아직 결제 기록이 없어요. 위 고정 과금이나 상점 버튼으로 바로 기록해 보세요.'))}
              </p>
              <div className="empty-log-actions">
                {hasActiveFilter ? (
                  <button type="button" className="btn btn-outline" onClick={resetFilters}>필터 초기화</button>
                ) : (monthFilter && sectionEntries.length > 0 ? (
                  <>
                    {latestEntryMonth && latestEntryMonth !== monthFilter && (
                      <button type="button" className="btn btn-outline" onClick={() => selectMonth(latestEntryMonth)}>
                        {formatMonthHeading(latestEntryMonth)} 보기
                      </button>
                    )}
                    <button type="button" className="btn btn-outline" onClick={() => pickMonth(null)}>전체 기간 보기</button>
                  </>
                ) : (
                  <button type="button" className="btn btn-outline" onClick={() => openEntry()} disabled={locked}>
                    <Icon name="ti-plus" />{isGoods ? '굿즈 기록' : '결제 기록'}
                  </button>
                ))}
              </div>
            </div>
          ) : showMonthGroups ? (
            <div className="log-groups">
              {groupedByMonth.map(group => (
                <div className="log-group" key={group.month}>
                  <div className="log-group-head">
                    <button
                      type="button"
                      className="log-group-title"
                      onClick={() => { selectMonth(group.month); setQuery(''); }}
                    >
                      <span>{formatMonthHeading(group.month)}</span>
                      <span className="log-group-count">{group.entries.length}건</span>
                    </button>
                    <span className="log-group-total">{money(group.total)}</span>
                  </div>
                  <ul className="log-list">{group.entries.map(renderLogRow)}</ul>
                </div>
              ))}
            </div>
          ) : (
            <ul className="log-list">{filteredEntries.map(renderLogRow)}</ul>
          )}
        </section>
      </div>
    </main>

    {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}

    {modal && <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) closeModal(); }}>
      <div className="modal" role="dialog" aria-modal="true"
        aria-label={modal === 'entry' ? '기록 편집' : (modal === 'cap' ? '월 한도 설정' : (isGoods ? '굿즈 빠른 기록 관리' : '과금 빠른 기록 관리'))}>
        {modal === 'entry' ? (
          <form onSubmit={e => void saveEntry(e)}>
            <h2 className="modal-title">{editing ? '기록 수정' : (isFormGoods ? '굿즈 기록 추가' : '결제 기록 추가')}</h2>
            {error && <div className="error-banner modal-error" role="alert">{error}
              <button type="button" onClick={() => setError('')} aria-label="오류 닫기">×</button></div>}

            <div className="form-group">
              <span className="form-label">분류 <span className="form-label-code">SECTOR</span></span>
              <div className="section-switch" role="group" aria-label="분류 선택">
                <button type="button" className={`section-opt ${form.section === 'billing' ? 'selected' : ''}`}
                  aria-pressed={form.section === 'billing'} onClick={() => changeFormSection('billing')}>과금</button>
                <button type="button" className={`section-opt ${form.section === 'goods' ? 'selected' : ''}`}
                  aria-pressed={form.section === 'goods'} onClick={() => changeFormSection('goods')}>굿즈</button>
              </div>
            </div>

            <div className="form-group">
              <span className="form-label">{isFormGoods ? '굿즈 유형' : '결제 유형'} <span className="form-label-code">TYPE</span></span>
              <div className="type-selector" role="group" aria-label="유형 선택">
                {formTypes.map(t => (
                  <button key={t.id} type="button" className={`type-opt ${form.type === t.id ? 'selected' : ''}`}
                    aria-pressed={form.type === t.id} onClick={() => setForm(prev => ({ ...prev, type: t.id }))}>
                    <Icon name={t.icon} /><span>{t.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="entry-amount">금액 (원)</label>
              <input className="form-input form-amount" id="entry-amount" type="text" inputMode="numeric" autoComplete="off"
                required placeholder="0" autoFocus={!editing} value={form.amount ? won(form.amount) : ''}
                onChange={e => formatNumericInput(e, amount => setForm(prev => ({ ...prev, amount })))} />
              <div className="amount-helpers">
                {isFormGoods ? (
                  <>
                    <button type="button" onClick={() => setForm(prev => ({ ...prev, amount: Math.min(MAX_AMOUNT, prev.amount + 5_000) }))}>+5천</button>
                    <button type="button" onClick={() => setForm(prev => ({ ...prev, amount: Math.min(MAX_AMOUNT, prev.amount + 10_000) }))}>+1만</button>
                    <button type="button" onClick={() => setForm(prev => ({ ...prev, amount: Math.min(MAX_AMOUNT, prev.amount + 30_000) }))}>+3만</button>
                    <button type="button" onClick={() => setForm(prev => ({ ...prev, amount: Math.min(MAX_AMOUNT, prev.amount + 50_000) }))}>+5만</button>
                  </>
                ) : (
                  <>
                    <button type="button" onClick={() => setForm(prev => ({ ...prev, amount: Math.min(MAX_AMOUNT, prev.amount + 10_000) }))}>+1만</button>
                    <button type="button" onClick={() => setForm(prev => ({ ...prev, amount: Math.min(MAX_AMOUNT, prev.amount + 50_000) }))}>+5만</button>
                    <button type="button" onClick={() => setForm(prev => ({ ...prev, amount: TRUCK_PRICE }))}>1트럭 (9.3만)</button>
                  </>
                )}
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label" htmlFor="entry-name">항목명</label>
                <input className="form-input" id="entry-name" maxLength={120} required
                  placeholder={isFormGoods ? '예: 관리자 아크릴 스탠드, 아트북' : '예: 헤드헌팅 조합, 오리지늄 1트럭'}
                  value={form.name} onChange={e => setForm(prev => ({ ...prev, name: e.target.value }))} />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="entry-date">날짜</label>
                <input className="form-input" id="entry-date" type="date" min={MIN_DATE} max={now} required
                  value={form.date} onChange={e => setForm(prev => ({ ...prev, date: e.target.value }))} />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="entry-note">
                {isFormGoods ? '구매처 / 메모 (선택)' : '픽업 / 메모 (선택)'} <span className="form-label-code">TAG</span>
              </label>
              <input className="form-input" id="entry-note" maxLength={MAX_NOTE_LENGTH}
                placeholder={isFormGoods ? '예: 공식 스토어, 팝업스토어, 예약 구매' : '예: 픽업 배너, 초회 2배, 전용 무기'}
                value={form.note ?? ''} onChange={e => setForm(prev => ({ ...prev, note: e.target.value }))} />
            </div>

            <div className="modal-actions">
              {editing && <button className="btn btn-text-danger modal-delete" type="button" onClick={() => void deleteEntry(editing)} disabled={locked}>삭제</button>}
              <button className="btn btn-outline" type="button" onClick={closeModal}>취소</button>
              <button className="btn btn-primary" type="submit" disabled={locked}>저장</button>
            </div>
          </form>
        ) : modal === 'cap' ? (
          <form onSubmit={e => void saveCap(e)}>
            <h2 className="modal-title">{isGoods ? '월 굿즈 한도 설정' : '월 과금 한도 설정'}</h2>
            {error && <div className="error-banner modal-error" role="alert">{error}
              <button type="button" onClick={() => setError('')} aria-label="오류 닫기">×</button></div>}
            <p className="modal-desc">
              {isGoods
                ? '이번 달 굿즈 지출이 설정한 한도를 넘으면 게이지와 월별 차트에 초과 표시가 뜹니다.'
                : '이번 달 과금이 설정한 한도를 넘으면 게이지와 월별 차트에 초과 표시가 뜹니다.'}
            </p>

            <div className="form-group">
              <label className="form-label" htmlFor="monthly-cap">월 한도 (원)</label>
              <input className="form-input form-amount" id="monthly-cap" type="text" inputMode="numeric" autoComplete="off"
                required autoFocus placeholder="100,000" value={capInput ? won(capInput) : ''}
                onChange={e => formatNumericInput(e, setCapInput)} />
              <div className="amount-helpers">
                {CAP_PRESETS.map(preset => (
                  <button key={preset} type="button" onClick={() => setCapInput(preset)}>{preset / 10000}만</button>
                ))}
              </div>
            </div>

            <div className="modal-actions">
              {activeCap !== null && (
                <button className="btn btn-text-danger modal-delete" type="button" onClick={() => void clearCap()} disabled={locked}>한도 해제</button>
              )}
              <button className="btn btn-outline" type="button" onClick={closeModal}>취소</button>
              <button className="btn btn-primary" type="submit" disabled={locked}>저장</button>
            </div>
          </form>
        ) : (
          <>
            <h2 className="modal-title">{isGoods ? '굿즈 빠른 기록 관리' : '과금 빠른 기록 관리'}</h2>
            {error && <div className="error-banner modal-error" role="alert">{error}
              <button type="button" onClick={() => setError('')} aria-label="오류 닫기">×</button></div>}

            {activePresets.length === 0 ? (
              <p className="preset-empty">등록된 빠른 기록이 없어요. 아래에서 자주 쓰는 항목을 추가해 보세요.</p>
            ) : (
              <>
                <p className="preset-hint">항목을 드래그해서 순서를 바꿀 수 있어요.</p>
                <ul className="preset-list">
                  {activePresets.map(p => (
                    <li
                      key={p.id}
                      data-preset-id={p.id}
                      draggable={!locked}
                      className={`preset-item ${editingPreset?.id === p.id ? 'editing' : ''} ${dragPresetId === p.id ? 'dragging' : ''} ${dragOverId === p.id ? 'drag-over' : ''}`}
                      onDragStart={e => onPresetDragStart(p.id, e)}
                      onDragOver={e => onPresetDragOver(p.id, e)}
                      onDrop={e => onPresetDrop(p.id, e)}
                      onDragEnd={onPresetDragEnd}
                    >
                      <span
                        className="preset-handle"
                        role="button"
                        tabIndex={0}
                        aria-label={`${p.name} 순서 이동`}
                        onKeyDown={e => onPresetHandleKeyDown(p.id, e)}
                        onTouchStart={() => onPresetTouchStart(p.id)}
                        onTouchMove={onPresetTouchMove}
                        onTouchEnd={onPresetTouchEnd}
                      >
                        <Icon name="ti-grip-vertical" />
                      </span>
                      <span className={`type-badge type-tag-${p.type}`}>{typeMeta[p.type].label}</span>
                      <span className="preset-item-name">{p.name}</span>
                      {p.amount !== undefined && <span className="preset-item-amt">{money(p.amount)}</span>}
                      <button type="button" className="icon-btn preset-action" aria-label={`${p.name} 수정`}
                        aria-pressed={editingPreset?.id === p.id} onClick={() => startEditPreset(p)} disabled={locked}>
                        <Icon name="ti-pencil" />
                      </button>
                      <button type="button" className="icon-btn del preset-action" aria-label={`${p.name} 삭제`}
                        onClick={() => void deletePreset(p)} disabled={locked}>
                        <Icon name="ti-trash" />
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <form className="preset-form" onSubmit={e => void savePreset(e)}>
              <h3 className="preset-form-title">{editingPreset ? `‘${editingPreset.name}’ 수정` : '새 빠른 기록 추가'}</h3>
              <div className="form-group">
                <span className="form-label">{isGoods ? '굿즈 유형' : '결제 유형'} <span className="form-label-code">TYPE</span></span>
                <div className="type-selector" role="group" aria-label="빠른 기록 유형 선택">
                  {activeTypes.map(t => (
                    <button key={t.id} type="button" className={`type-opt ${presetForm.type === t.id ? 'selected' : ''}`}
                      aria-pressed={presetForm.type === t.id} onClick={() => setPresetForm(prev => ({ ...prev, type: t.id }))}>
                      <Icon name={t.icon} /><span>{t.label}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label" htmlFor="preset-name">이름</label>
                  <input ref={presetNameRef} className="form-input" id="preset-name" maxLength={MAX_PRESET_NAME_LENGTH} required
                    placeholder={isGoods ? '예: 아크릴 스탠드, 포토카드' : '예: 월정액, 헤드헌팅 조합'}
                    value={presetForm.name} onChange={e => setPresetForm(prev => ({ ...prev, name: e.target.value }))} />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="preset-amount">기본 금액 (선택)</label>
                  <input className="form-input preset-amount-input" id="preset-amount" type="text" inputMode="numeric" autoComplete="off"
                    placeholder="직접 입력" value={presetForm.amount ? won(presetForm.amount) : ''}
                    onChange={e => formatNumericInput(e, amount => setPresetForm(prev => ({ ...prev, amount })))} />
                </div>
              </div>
              <div className="modal-actions">
                {editingPreset ? (
                  <button className="btn btn-outline" type="button" onClick={() => { resetPresetForm(section); setError(''); }}>수정 취소</button>
                ) : (
                  <button className="btn btn-outline" type="button" onClick={closeModal}>닫기</button>
                )}
                <button className="btn btn-primary" type="submit" disabled={locked}>{editingPreset ? '저장' : '추가'}</button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>}
  </div>;
}
