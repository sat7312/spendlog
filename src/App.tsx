import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  api,
  MAX_AMOUNT,
  MAX_NOTE_LENGTH,
  MIN_DATE,
  seoulToday,
  SPEND_TYPES,
  toBackup,
  TRUCK_PRICE,
  type EndfieldData,
  type EntryInput,
  type SpendEntry,
  type SpendType,
} from './api';

type ShopItem = {
  id: string;
  type: SpendType;
  label: string;
  name: string;
  amount: number;
  tag: string;
};

const QUICK_SHOP: readonly ShopItem[] = [
  { id: 'starter', type: 'pack', label: '장비 특가 패키지', name: '장비 특가 패키지', amount: 1200, tag: '1X' },
  { id: 'weapon', type: 'pack', label: '스페셜 무기고', name: '스페셜 무기고 패키지', amount: 18000, tag: 'WPN' },
  { id: 'headhunt', type: 'pack', label: '헤드헌팅 조합', name: '헤드헌팅 조합', amount: 20000, tag: 'PICKUP' },
  { id: 'protocol', type: 'pack', label: '프로토콜 기원 조합', name: '프로토콜 기원 조합', amount: 40000, tag: 'PACK' },
  { id: 'truck', type: 'originium', label: '오리지늄 1트럭', name: '오리지늄 1트럭', amount: 93000, tag: 'TRUCK' },
];

const CAP_PRESETS = [50_000, 100_000, 200_000, 300_000];
const emptyData: EndfieldData = { monthlyCap: null, entries: [] };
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
const savedTheme = (): 'light' | 'dark' => {
  try { return localStorage.getItem(themeKey) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
};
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
  const [theme, setTheme] = useState<'light' | 'dark'>(savedTheme);
  const [menuOpen, setMenuOpen] = useState(false);
  const [modal, setModal] = useState<'entry' | 'cap' | null>(null);
  const [editing, setEditing] = useState<SpendEntry | null>(null);
  const [form, setForm] = useState<EntryInput>({ type: 'pack', name: '', amount: 0, date: seoulToday(), note: '' });
  const [capInput, setCapInput] = useState(0);
  const [monthFilter, setMonthFilter] = useState<string | null>(() => monthKey(seoulToday()));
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
    document.body.dataset.theme = theme;
    try { localStorage.setItem(themeKey, theme); } catch { /* 현재 화면 테마만 유지 */ }
  }, [theme]);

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

  const now = seoulToday();
  const currentYear = Number(now.slice(0, 4));
  const thisMonth = monthKey(now);
  const lastMonth = shiftMonth(thisMonth, -1);

  // 같은 날짜는 최근 기록 순으로 정렬합니다.
  const sortedEntries = data.entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date) || b.index - a.index)
    .map(({ entry }) => entry);

  const totalAmount = sortedEntries.reduce((sum, e) => sum + e.amount, 0);
  const thisMonthEntries = sortedEntries.filter(e => monthKey(e.date) === thisMonth);
  const thisMonthTotal = thisMonthEntries.reduce((sum, e) => sum + e.amount, 0);
  const lastMonthTotal = sortedEntries.filter(e => monthKey(e.date) === lastMonth).reduce((sum, e) => sum + e.amount, 0);
  const monthDiff = thisMonthTotal - lastMonthTotal;
  const diffText = monthDiff === 0 ? '지난달과 같아요' : `지난달보다 ${money(Math.abs(monthDiff))} ${monthDiff > 0 ? '더' : '덜'}`;

  const recentMonths = Array.from({ length: 6 }, (_, i) => shiftMonth(thisMonth, -i));
  const recentAverage = Math.round(
    sortedEntries.filter(e => recentMonths.includes(monthKey(e.date))).reduce((sum, e) => sum + e.amount, 0) / 6,
  );

  const thisMonthMonthly = thisMonthEntries.find(e => e.type === 'monthly') ?? null;
  const thisMonthPass = thisMonthEntries.find(e => e.type === 'pass') ?? null;

  const capRatio = data.monthlyCap ? thisMonthTotal / data.monthlyCap : 0;
  const capPct = data.monthlyCap ? Math.round(capRatio * 100) : 0;
  const capOver = data.monthlyCap !== null && thisMonthTotal > data.monthlyCap;
  const capWarn = data.monthlyCap !== null && !capOver && capRatio >= 0.8;

  const typeBreakdown = SPEND_TYPES.map(t => {
    const amount = sortedEntries.filter(e => e.type === t.id).reduce((sum, e) => sum + e.amount, 0);
    return { ...t, amount, pct: totalAmount > 0 ? Math.round((amount / totalAmount) * 100) : 0 };
  });

  const trimmedQuery = query.trim();
  const isSearching = trimmedQuery !== '';
  const latestEntryMonth = sortedEntries[0] ? monthKey(sortedEntries[0].date) : null;
  const filteredEntries = sortedEntries.filter(e => {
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

  const closeModal = () => { setModal(null); setError(''); };

  function openEntry(entry: SpendEntry | null = null, preset?: ShopItem) {
    setError('');
    setEditing(entry);
    if (entry) {
      setForm({ type: entry.type, name: entry.name, amount: entry.amount, date: entry.date, note: entry.note ?? '' });
    } else if (preset) {
      setForm({ type: preset.type, name: preset.name, amount: preset.amount, date: now, note: '' });
    } else {
      setForm({ type: typeFilter === 'all' ? 'pack' : typeFilter, name: '', amount: 0, date: now, note: '' });
    }
    setModal('entry');
  }

  function openCapModal() {
    setError('');
    setCapInput(data.monthlyCap ?? 100_000);
    setModal('cap');
  }

  async function quickLogRoutine(type: 'monthly' | 'pass', name: string, amount: number) {
    if (await run(
      () => api.addEntry({ type, name, amount, date: now }),
      `${name} ${money(amount)}을 기록했어요`,
    )) {
      if (monthFilter !== null && monthFilter !== thisMonth) setMonthFilter(thisMonth);
    }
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
      type: form.type,
      name: form.name.trim(),
      amount: form.amount,
      date: form.date,
      note: form.note?.trim() || undefined,
    };
    const toastMsg = editing ? '결제 기록을 수정했어요' : '결제 기록을 추가했어요';
    if (await run(() => editing ? api.updateEntry(editing.id, payload) : api.addEntry(payload), toastMsg)) {
      if (monthFilter && monthFilter !== monthKey(payload.date)) setMonthFilter(monthKey(payload.date));
      if (typeFilter !== 'all' && typeFilter !== payload.type) setTypeFilter('all');
      if (trimmedQuery && !`${payload.name} ${payload.note ?? ''}`.toLowerCase().includes(trimmedQuery.toLowerCase())) {
        setQuery('');
      }
      closeModal();
    }
  }

  async function deleteEntry(entry: SpendEntry) {
    if (!window.confirm('이 결제 기록을 삭제하시겠습니까?')) return;
    if (await run(() => api.deleteEntry(entry.id), '결제 기록을 삭제했어요')) closeModal();
  }

  async function saveCap(event: FormEvent) {
    event.preventDefault();
    if (!Number.isSafeInteger(capInput) || capInput <= 0 || capInput > MAX_AMOUNT) {
      setError('월 한도는 1원부터 10억 원까지 입력해 주세요'); return;
    }
    if (await run(() => api.setMonthlyCap(capInput), `월 한도를 ${money(capInput)}으로 설정했어요`)) closeModal();
  }

  async function clearCap() {
    if (await run(() => api.setMonthlyCap(null), '월 과금 한도를 해제했어요')) closeModal();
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

  return <div id="app">
    <header className="topbar">
      <div className="topbar-row">
        <div className="wordmark">
          <span className="wordmark-mark" aria-hidden="true" />
          <span className="wordmark-brand">ENDFIELD</span>
          <span className="wordmark-sep" aria-hidden="true">//</span>
          <span className="wordmark-sub">BILLING TERMINAL</span>
        </div>
        <div className="topbar-tools">
          <button className="btn btn-primary topbar-add" onClick={() => openEntry()} disabled={locked}>
            <Icon name="ti-plus" />결제 기록
          </button>
          <button className="icon-btn" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            aria-label={theme === 'light' ? '다크 모드로 전환' : '라이트 모드로 전환'}>
            <Icon name={theme === 'light' ? 'ti-moon' : 'ti-sun'} />
          </button>
          <div className="menu" ref={menuRef}>
            <button className="icon-btn" onClick={() => setMenuOpen(v => !v)} aria-label="메뉴"
              aria-haspopup="menu" aria-expanded={menuOpen}><Icon name="ti-menu-2" /></button>
            {menuOpen && <div className="menu-panel" role="menu">
              <button role="menuitem" onClick={menuAction(openCapModal)} disabled={locked}><Icon name="ti-gauge" />월 과금 한도 설정</button>
              <button role="menuitem" onClick={menuAction(exportBackup)} disabled={loadError !== ''}><Icon name="ti-download" />데이터 백업</button>
              <button role="menuitem" onClick={menuAction(() => backupFileRef.current?.click())} disabled={locked}><Icon name="ti-upload" />데이터 복원</button>
            </div>}
          </div>
          <input ref={backupFileRef} type="file" accept=".json,application/json" hidden onChange={e => void restoreBackup(e.target.files?.[0])} />
        </div>
      </div>
    </header>

    <main id="main">
      {loadError && <div className="error-banner" role="alert">{loadError}
        <button className="error-action" onClick={() => void reload()} disabled={busy}>다시 불러오기</button></div>}
      {!modal && error && <div className="error-banner" role="alert">{error}
        <button type="button" onClick={() => setError('')} aria-label="오류 닫기">×</button></div>}

      <div className="console-grid">
        {/* 좌측 상단: AIC 결제 요약 + 예산 게이지 + 유형 분포 */}
        <section className="panel hero-panel" aria-label="과금 요약">
          <div className="panel-head">
            <div>
              <span className="kicker" aria-hidden="true">AIC BILLING // TOTAL EXPENDITURE</span>
              <h1 className="panel-title">엔드필드 누적 과금</h1>
            </div>
            <span className="truck-badge" aria-label={`1트럭 93,000원 기준 약 ${trucks(totalAmount)}트럭`}>
              ≈ {trucks(totalAmount)} 트럭
            </span>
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
              <dt>결제 횟수</dt>
              <dd>{sortedEntries.length}회</dd>
              <span className="stat-note">이번 달 {thisMonthEntries.length}회</span>
            </div>
          </dl>

          <div className={`cap-block ${capOver ? 'over' : capWarn ? 'warn' : ''}`}>
            <div className="cap-head">
              <span className="cap-label">
                이번 달 한도
                {capOver && <span className="cap-alert">초과</span>}
              </span>
              <span className="cap-value">
                {data.monthlyCap ? `${money(thisMonthTotal)} / ${money(data.monthlyCap)} (${capPct}%)` : '미설정'}
              </span>
              <button type="button" className="link-btn" onClick={openCapModal} disabled={locked}>
                {data.monthlyCap ? '변경' : '한도 설정'}
              </button>
            </div>
            {data.monthlyCap !== null && (
              <div className="cap-track" aria-hidden="true">
                <span className="cap-fill" style={{ width: `${Math.min(100, capRatio * 100)}%` }} />
              </div>
            )}
          </div>

          <div className="breakdown" aria-label="결제 유형 비중">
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

        {/* 우측 상단: 이번 달 고정 과금 체크 + 상점 퀵 기록 */}
        <section className="panel quick-panel" aria-label="고정 과금 및 상점 빠른 기록">
          <div className="panel-head compact">
            <div>
              <span className="kicker" aria-hidden="true">MONTHLY PROTOCOL // {thisMonth}</span>
              <h2 className="panel-title">이번 달 고정 과금</h2>
            </div>
          </div>

          <div className="routine-grid">
            <div className={`routine-card ${thisMonthMonthly ? 'done' : ''}`}>
              <div className="routine-top">
                <span className="routine-name"><Icon name="ti-calendar" />월정액</span>
                <span className="routine-status">{thisMonthMonthly ? '결제 완료' : '미결제'}</span>
              </div>
              <div className="routine-bottom">
                <span className="routine-price">5,900원</span>
                {thisMonthMonthly
                  ? <button type="button" className="routine-btn ghost" onClick={() => openEntry(thisMonthMonthly)}>
                      {formatLogDate(thisMonthMonthly.date, currentYear)} 기록
                    </button>
                  : <button type="button" className="routine-btn" disabled={locked}
                      onClick={() => void quickLogRoutine('monthly', '월정액', 5900)}>바로 기록</button>}
              </div>
            </div>

            <div className={`routine-card ${thisMonthPass ? 'done' : ''}`}>
              <div className="routine-top">
                <span className="routine-name"><Icon name="ti-ticket" />프로토콜 통행증</span>
                <span className="routine-status">{thisMonthPass ? '결제 완료' : '미결제'}</span>
              </div>
              <div className="routine-bottom">
                <span className="routine-price">12,000원</span>
                {thisMonthPass
                  ? <button type="button" className="routine-btn ghost" onClick={() => openEntry(thisMonthPass)}>
                      {formatLogDate(thisMonthPass.date, currentYear)} 기록
                    </button>
                  : <button type="button" className="routine-btn" disabled={locked}
                      onClick={() => void quickLogRoutine('pass', '프로토콜 통행증', 12000)}>바로 기록</button>}
              </div>
            </div>
          </div>

          <div className="store-section">
            <div className="panel-head compact">
              <h2 className="panel-subtitle">상점 빠른 기록</h2>
              <span className="kicker" aria-hidden="true">QUICK STORE</span>
            </div>
            <div className="store-grid">
              {QUICK_SHOP.map(item => (
                <button key={item.id} type="button" className="store-btn" disabled={locked} onClick={() => openEntry(null, item)}>
                  <span className="store-top">
                    <span className="store-tag">{item.tag}</span>
                    <span className="store-price">{money(item.amount)}</span>
                  </span>
                  <span className="store-name">{item.label}</span>
                </button>
              ))}
              <button type="button" className="store-btn custom" disabled={locked} onClick={() => openEntry()}>
                <span className="store-top">
                  <span className="store-tag">CUSTOM</span>
                  <Icon name="ti-plus" />
                </span>
                <span className="store-name">직접 금액 입력</span>
              </button>
            </div>
          </div>
        </section>

        {/* 좌측 하단: 월별 과금 추이 */}
        <section className="panel trend-panel" aria-label="월별 과금 추이">
          <div className="panel-head compact">
            <div>
              <span className="kicker" aria-hidden="true">MONTHLY TREND</span>
              <h2 className="panel-title">월별 과금 추이</h2>
            </div>
            {monthFilter
              ? <button type="button" className="link-btn" onClick={() => setMonthFilter(null)}>전체 기간 보기</button>
              : <span className="panel-hint">막대를 눌러 월별 필터</span>}
          </div>
          <MonthlyTrend entries={sortedEntries} activeMonth={monthFilter} monthlyCap={data.monthlyCap} onPick={setMonthFilter} />
        </section>

        {/* 우측 하단: 결제 로그 */}
        <section className="panel log-panel" aria-label="결제 로그">
          <div className="panel-head compact">
            <div className="log-title-wrap">
              <span className="kicker" aria-hidden="true">ACQUISITION FEED</span>
              <div className="log-title-row">
                <h2 className="panel-title">결제 로그</h2>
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

          <div className="month-nav" aria-label="월별 기록 선택">
            <div className="month-stepper">
              <button
                type="button"
                className="icon-btn month-step-btn"
                aria-label="이전 달"
                disabled={monthFilter !== null && monthFilter <= '2000-01'}
                onClick={() => setMonthFilter(prev => prev ? shiftMonth(prev, -1) : shiftMonth(thisMonth, -1))}
              >
                <Icon name="ti-chevron-left" />
              </button>
              <span className="month-current">
                {monthFilter ? formatMonthHeading(monthFilter) : '전체 기간'}
              </span>
              <button
                type="button"
                className="icon-btn month-step-btn"
                aria-label="다음 달"
                disabled={monthFilter === null || monthFilter >= thisMonth}
                onClick={() => setMonthFilter(prev => prev ? shiftMonth(prev, 1) : thisMonth)}
              >
                <Icon name="ti-chevron-right" />
              </button>
            </div>
            <div className="month-nav-actions">
              {monthFilter !== thisMonth && (
                <button type="button" className="month-chip" onClick={() => setMonthFilter(thisMonth)}>이번 달</button>
              )}
              <button
                type="button"
                className={`month-chip ${monthFilter === null ? 'active' : ''}`}
                aria-pressed={monthFilter === null}
                onClick={() => setMonthFilter(prev => prev === null ? thisMonth : null)}
              >
                전체 기간
              </button>
            </div>
          </div>

          <div className="log-toolbar">
            <div className="type-pills" role="group" aria-label="결제 유형 필터">
              <button type="button" className={`type-pill ${typeFilter === 'all' ? 'active' : ''}`}
                aria-pressed={typeFilter === 'all'} onClick={() => setTypeFilter('all')}>전체</button>
              {SPEND_TYPES.map(t => (
                <button key={t.id} type="button" className={`type-pill ${typeFilter === t.id ? 'active' : ''}`}
                  aria-pressed={typeFilter === t.id} onClick={() => setTypeFilter(t.id)}>{t.label}</button>
              ))}
            </div>
            <div className="log-search">
              <Icon name="ti-search" />
              <input type="search" value={query} onChange={e => setQuery(e.target.value)}
                placeholder="항목명·픽업 메모 검색" aria-label="항목명·픽업 메모 검색" />
              {query && <button type="button" className="search-clear" onClick={() => setQuery('')} aria-label="검색어 지우기">×</button>}
            </div>
          </div>

          {filteredEntries.length === 0 ? (
            <div className="empty-log">
              <p>
                {hasActiveFilter
                  ? '조건에 맞는 결제 기록이 없어요.'
                  : (monthFilter && sortedEntries.length > 0
                    ? `${formatMonthHeading(monthFilter)}에는 결제 기록이 없어요.`
                    : '아직 결제 기록이 없어요. 위 고정 과금이나 상점 버튼으로 바로 기록해 보세요.')}
              </p>
              <div className="empty-log-actions">
                {hasActiveFilter ? (
                  <button type="button" className="btn btn-outline" onClick={resetFilters}>필터 초기화</button>
                ) : (monthFilter && sortedEntries.length > 0 ? (
                  <>
                    {latestEntryMonth && latestEntryMonth !== monthFilter && (
                      <button type="button" className="btn btn-outline" onClick={() => setMonthFilter(latestEntryMonth)}>
                        {formatMonthHeading(latestEntryMonth)} 보기
                      </button>
                    )}
                    <button type="button" className="btn btn-outline" onClick={() => setMonthFilter(null)}>전체 기간 보기</button>
                  </>
                ) : (
                  <button type="button" className="btn btn-outline" onClick={() => openEntry()} disabled={locked}>
                    <Icon name="ti-plus" />결제 기록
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
                      onClick={() => { setMonthFilter(group.month); setQuery(''); }}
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
      <div className="modal" role="dialog" aria-modal="true" aria-label={modal === 'entry' ? '결제 기록 편집' : '월 과금 한도 설정'}>
        {modal === 'entry' ? (
          <form onSubmit={e => void saveEntry(e)}>
            <h2 className="modal-title">{editing ? '결제 기록 수정' : '결제 기록 추가'}</h2>
            {error && <div className="error-banner modal-error" role="alert">{error}
              <button type="button" onClick={() => setError('')} aria-label="오류 닫기">×</button></div>}

            <div className="form-group">
              <span className="form-label">결제 유형 <span className="form-label-code">TYPE</span></span>
              <div className="type-selector" role="group" aria-label="결제 유형 선택">
                {SPEND_TYPES.map(t => (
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
                <button type="button" onClick={() => setForm(prev => ({ ...prev, amount: Math.min(MAX_AMOUNT, prev.amount + 10_000) }))}>+1만</button>
                <button type="button" onClick={() => setForm(prev => ({ ...prev, amount: Math.min(MAX_AMOUNT, prev.amount + 50_000) }))}>+5만</button>
                <button type="button" onClick={() => setForm(prev => ({ ...prev, amount: TRUCK_PRICE }))}>1트럭 (9.3만)</button>
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label className="form-label" htmlFor="entry-name">항목명</label>
                <input className="form-input" id="entry-name" maxLength={120} required placeholder="예: 헤드헌팅 조합, 오리지늄 1트럭"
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
                픽업 / 메모 (선택) <span className="form-label-code">TAG</span>
              </label>
              <input className="form-input" id="entry-note" maxLength={MAX_NOTE_LENGTH} placeholder="예: 픽업 배너, 초회 2배, 전용 무기"
                value={form.note ?? ''} onChange={e => setForm(prev => ({ ...prev, note: e.target.value }))} />
            </div>

            <div className="modal-actions">
              {editing && <button className="btn btn-text-danger modal-delete" type="button" onClick={() => void deleteEntry(editing)} disabled={locked}>삭제</button>}
              <button className="btn btn-outline" type="button" onClick={closeModal}>취소</button>
              <button className="btn btn-primary" type="submit" disabled={locked}>저장</button>
            </div>
          </form>
        ) : (
          <form onSubmit={e => void saveCap(e)}>
            <h2 className="modal-title">월 과금 한도 설정</h2>
            {error && <div className="error-banner modal-error" role="alert">{error}
              <button type="button" onClick={() => setError('')} aria-label="오류 닫기">×</button></div>}
            <p className="modal-desc">이번 달 과금이 설정한 한도를 넘으면 게이지와 월별 차트에 초과 표시가 뜹니다.</p>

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
              {data.monthlyCap !== null && (
                <button className="btn btn-text-danger modal-delete" type="button" onClick={() => void clearCap()} disabled={locked}>한도 해제</button>
              )}
              <button className="btn btn-outline" type="button" onClick={closeModal}>취소</button>
              <button className="btn btn-primary" type="submit" disabled={locked}>저장</button>
            </div>
          </form>
        )}
      </div>
    </div>}
  </div>;
}
