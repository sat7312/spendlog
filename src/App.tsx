import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { api, ICONS, MAX_AMOUNT, MIN_DATE, type Category, type ExpenseRecord, type RecordInput, type SpendlogData } from './api';

const iconLabels: Record<string, string> = {
  'ti-calendar': '월정액·달력',
  'ti-ticket': '통행증·패스',
  'ti-package': '패키지',
  'ti-diamond': '오리지늄·보석',
  'ti-sword': '무기고·장비',
  'ti-sparkles': '헤드헌팅·픽업',
  'ti-device-gamepad-2': '게임',
  'ti-palette': '커스텀·스킨',
  'ti-plane': '여행',
  'ti-music': '음악',
  'ti-book': '도서',
  'ti-camera': '카메라',
  'ti-run': '활동',
  'ti-trophy': '업적·이벤트',
  'ti-pizza': '식비',
  'ti-shirt': '의상·코디',
  'ti-ball-football': '스포츠',
  'ti-headphones': '오디오',
};
const endfieldCategories: Category[] = [
  { id: 'monthly', name: '월정액', icon: 'ti-calendar' },
  { id: 'pass', name: '프로토콜 통행증', icon: 'ti-ticket' },
  { id: 'pack', name: '패키지', icon: 'ti-package' },
  { id: 'originium', name: '오리지늄 충전', icon: 'ti-diamond' },
];
type ShopPreset = { label: string; name: string; amount: number; keywords: string[] };
const shopPresets: ShopPreset[] = [
  { label: '월정액', name: '월정액', amount: 5900, keywords: ['월정액', '월간'] },
  { label: '통행증', name: '프로토콜 통행증', amount: 12000, keywords: ['통행증', '패스'] },
  { label: '장비 특가', name: '장비 특가 패키지', amount: 1200, keywords: ['패키지', '조합', '무기'] },
  { label: '헤드헌팅 조합', name: '헤드헌팅 조합', amount: 20000, keywords: ['패키지', '조합', '헤드헌팅'] },
  { label: '오리지늄 1트럭', name: '오리지늄 1트럭', amount: 93000, keywords: ['오리지늄', '충전', '트럭'] },
];
const ALL = '__all__';
const emptyData: SpendlogData = { categories: [], records: [] };
const won = (value: number) => value.toLocaleString('ko-KR');
const money = (value: number) => `${won(value)}원`;
const seoulToday = () => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
};
const monthKey = (date: string) => date.slice(0, 7);
const themeKey = 'spendlog_theme';
// 저장소를 쓸 수 없으면 기본 테마를 쓰고, 바꾼 테마는 이번 화면에만 적용합니다.
const savedTheme = (): 'light' | 'dark' => {
  try { return localStorage.getItem(themeKey) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
};
const errorMessage = (e: unknown, fallback: string) => e instanceof Error ? e.message : fallback;

function Icon({ name }: { name: string }) { return <i className={`ti ${name}`} aria-hidden="true" />; }

// 금액을 막대 위에 짧게 적습니다. 예: 83,900 → 8.4만
const shortWon = (value: number) => value >= 10000
  ? `${(Math.round(value / 1000) / 10).toLocaleString('ko-KR')}만` : won(value);
const shiftMonth = (key: string, diff: number) => {
  const d = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 + diff, 1));
  return d.toISOString().slice(0, 7);
};
const weekday = (date: string) => '일월화수목금토'[new Date(`${date}T00:00:00Z`).getUTCDay()];
const formatMonthLabel = (month: string, currentYear: number) => {
  const year = Number(month.slice(0, 4)), mon = Number(month.slice(5, 7));
  return year !== currentYear ? `${year}년 ${mon}월` : `${mon}월`;
};
const formatDayLabel = (date: string, currentYear: number) => {
  const year = Number(date.slice(0, 4)), mon = Number(date.slice(5, 7)), d = Number(date.slice(8));
  return `${year !== currentYear ? `${year}년 ` : ''}${mon}월 ${d}일 ${weekday(date)}요일`;
};
const formatShortDate = (date: string, currentYear: number) => {
  const year = Number(date.slice(0, 4)), mon = Number(date.slice(5, 7)), d = Number(date.slice(8));
  return year !== currentYear ? `${String(year).slice(2)}.${mon}.${d}` : `${mon}.${d}`;
};

// 최근 12개월 중 첫 기록이 있는 달부터 이번 달까지 보여 줍니다(최소 6개월).
// 달력에서 보고 있는 달을 진하게 칠하고, 막대를 누르면 달력이 그 달로 넘어갑니다.
function MonthBars({ records, active, onPick }: { records: ExpenseRecord[]; active: string; onPick: (month: string) => void }) {
  const plotRef = useRef<HTMLDivElement>(null);
  const current = monthKey(seoulToday());
  const months = Array.from({ length: 12 }, (_, i) => shiftMonth(current, i - 11));
  const values = months.map(key => records.filter(r => monthKey(r.date) === key).reduce((sum, r) => sum + r.amount, 0));
  const first = values.findIndex(value => value > 0);
  const start = Math.min(first < 0 ? 6 : first, 6);
  const shown = months.slice(start).map((key, i) => ({ key, value: values[start + i] ?? 0 }));
  const max = Math.max(...shown.map(m => m.value), 1);

  useEffect(() => {
    const plot = plotRef.current;
    if (!plot) return;
    const currentBar = plot.querySelector<HTMLButtonElement>('.bar.current');
    if (currentBar && typeof currentBar.scrollIntoView === 'function') {
      currentBar.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else {
      plot.scrollLeft = plot.scrollWidth;
    }
  }, [active, shown.length]);

  return <figure className="bars" aria-label="월별 지출">
    <figcaption className="section-head"><span className="bars-caption">월별 지출</span><span className="section-code">MONTHLY</span></figcaption>
    <div className="bars-plot" ref={plotRef}>
      {shown.map(({ key, value }) => <button className={`bar ${key === active ? 'current' : ''} ${value === 0 ? 'empty' : ''}`} key={key}
        onClick={() => onPick(key)} aria-pressed={key === active}
        aria-label={`${Number(key.slice(0, 4))}년 ${Number(key.slice(5, 7))}월 ${money(value)}`}>
        <span className="bar-stage">
          {value > 0 && <span className="bar-value">{shortWon(value)}</span>}
          <span className="bar-fill" style={value ? { height: `${Math.max(3, (value / max) * 82)}%` } : undefined} />
        </span>
        <span className="bar-label">{key.slice(5, 7) === '01' ? `${key.slice(2, 4)}년 ` : ''}{Number(key.slice(5, 7))}월</span>
      </button>)}
    </div>
  </figure>;
}

// 한 달을 달력으로 보여 줍니다. 그날 쓴 금액이 클수록 칸이 진해집니다.
function Calendar({ records, month, day, onMonth, onDay }: {
  records: ExpenseRecord[]; month: string; day: string | null;
  onMonth: (month: string) => void; onDay: (day: string | null) => void;
}) {
  const today = seoulToday();
  const currentMonth = monthKey(today);
  const currentYear = Number(today.slice(0, 4));
  const year = Number(month.slice(0, 4)), mon = Number(month.slice(5, 7));
  const lead = new Date(Date.UTC(year, mon - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const totals: Record<string, number> = {};
  records.forEach(r => { if (monthKey(r.date) === month) totals[r.date] = (totals[r.date] ?? 0) + r.amount; });
  const hasSpend = Object.keys(totals).length > 0;
  const max = Math.max(...Object.values(totals), 1);
  const level = (value: number) => value ? Math.min(4, Math.ceil((value / max) * 4)) : 0;
  return <section className="calendar" aria-label={`${year}년 ${mon}월 달력`}>
    <div className="cal-head">
      <button className="icon-btn" onClick={() => onMonth(shiftMonth(month, -1))} aria-label="이전 달"><Icon name="ti-chevron-left" /></button>
      <div className="cal-title-group">
        <span className="cal-title">{formatMonthLabel(month, currentYear)}</span>
        {month !== currentMonth && <button className="cal-today-btn" onClick={() => onMonth(currentMonth)}>이번 달</button>}
      </div>
      <button className="icon-btn" onClick={() => onMonth(shiftMonth(month, 1))} aria-label="다음 달"
        disabled={month >= currentMonth}><Icon name="ti-chevron-right" /></button>
    </div>
    <div className="cal-grid">
      {[...'일월화수목금토'].map(w => <span className="cal-week" key={w}>{w}</span>)}
      {Array.from({ length: lead }, (_, i) => <span key={`lead-${i}`} />)}
      {Array.from({ length: days }, (_, i) => {
        const date = `${month}-${String(i + 1).padStart(2, '0')}`;
        const value = totals[date] ?? 0;
        return <button key={date} className={`cal-day lv${level(value)} ${date === day ? 'picked' : ''} ${date === today ? 'today' : ''}`}
          disabled={date > today} aria-pressed={date === day} onClick={() => onDay(date === day ? null : date)}
          aria-label={`${mon}월 ${i + 1}일${value ? ` ${money(value)}` : ''}`}>
          <span className="cal-num">{i + 1}</span>
          {value > 0 && <span className="cal-amt">{shortWon(value)}</span>}
        </button>;
      })}
    </div>
    {hasSpend && <div className="cal-legend" aria-hidden="true">
      <span>적음</span>
      <span className="cal-swatch lv1" />
      <span className="cal-swatch lv2" />
      <span className="cal-swatch lv3" />
      <span className="cal-swatch lv4" />
      <span>많음</span>
    </div>}
  </section>;
}

// 한 달 동안 카테고리마다 얼마를 썼는지 비중 막대로 보여 줍니다. 줄을 누르면 그 카테고리로 넘어갑니다.
function CategoryShare({ categories, records, month, selected, onPick }: {
  categories: Category[]; records: ExpenseRecord[]; month: string; selected: string; onPick: (id: string) => void;
}) {
  const currentYear = Number(seoulToday().slice(0, 4));
  const rows = categories.map(c => ({
    c, value: records.filter(r => r.category === c.id && monthKey(r.date) === month).reduce((sum, r) => sum + r.amount, 0),
  })).sort((a, b) => b.value - a.value);
  const sum = rows.reduce((acc, row) => acc + row.value, 0);
  return <section className="share" aria-label="카테고리별 비중">
    <div className="share-head">
      <h2 className="bars-caption">{formatMonthLabel(month, currentYear)} 카테고리별 비중</h2>
      {sum > 0 && <span className="share-total">{money(sum)}</span>}
    </div>
    {sum === 0 ? <p className="share-empty">이 달엔 기록이 없어요.</p>
      : <ul>{rows.map(({ c, value }) => <li key={c.id}>
        <button className={`share-row ${c.id === selected ? 'active' : ''}`} onClick={() => onPick(c.id)}
          aria-label={`${c.name} ${money(value)}, ${Math.round((value / sum) * 100)}%`}>
          <span className="share-name"><Icon name={c.icon} />{c.name}</span>
          <span className="share-pct">{Math.round((value / sum) * 100)}%</span>
          <span className="share-amt">{money(value)}</span>
          <span className="share-track"><span className="share-fill" style={{ width: `${(value / sum) * 100}%` }} /></span>
        </button>
      </li>)}</ul>}
  </section>;
}

export default function App() {
  const [data, setData] = useState<SpendlogData>(emptyData);
  const [selected, setSelected] = useState('');
  const [theme, setTheme] = useState<'light' | 'dark'>(savedTheme);
  const [modal, setModal] = useState<'record' | 'categories' | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editing, setEditing] = useState<ExpenseRecord | null>(null);
  const [form, setForm] = useState<RecordInput>({ category: '', name: '', amount: 0, date: seoulToday() });
  const [catName, setCatName] = useState('');
  const [catIcon, setCatIcon] = useState<string>(ICONS[0]);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const catNameRef = useRef<HTMLInputElement>(null);
  const [viewMonth, setViewMonth] = useState(() => monthKey(seoulToday()));
  const [day, setDay] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 화면의 데이터가 저장된 데이터와 다를 수 있을 때의 안내입니다. 비어 있지 않으면 다시 불러올 때까지 변경과 백업을 막습니다.
  const [loadError, setLoadError] = useState('');
  const locked = busy || loadError !== '';
  const fileRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const chipsRef = useRef<HTMLElement>(null);
  const [chipsScroll, setChipsScroll] = useState({ left: false, right: false });

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => { setToast(''); toastTimer.current = null; }, 2800);
  };

  const updateChipsScroll = () => {
    const el = chipsRef.current;
    if (!el) return;
    setChipsScroll({
      left: el.scrollLeft > 4,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
    });
  };

  const scrollChips = (delta: number) => {
    const el = chipsRef.current;
    if (!el) return;
    if (typeof el.scrollBy === 'function') el.scrollBy({ left: delta, behavior: 'smooth' });
    else el.scrollLeft += delta;
  };

  const load = async () => {
    const next = await api.data();
    setData(next);
    setSelected(current => {
      if (current === ALL) return next.categories.length > 1 ? ALL : next.categories[0]?.id ?? '';
      if (next.categories.some(c => c.id === current)) return current;
      if (next.categories.length > 1) return ALL;
      return next.categories[0]?.id ?? '';
    });
  };

  useEffect(() => {
    load().catch(e => setLoadError(`데이터를 불러오지 못했습니다. (${errorMessage(e, '요청에 실패했습니다')})`));
    return () => { if (toastTimer.current !== null) window.clearTimeout(toastTimer.current); };
  }, []);
  useEffect(() => {
    updateChipsScroll();
    window.addEventListener('resize', updateChipsScroll);
    const el = chipsRef.current;
    const ro = typeof ResizeObserver !== 'undefined' && el ? new ResizeObserver(updateChipsScroll) : null;
    if (ro && el) ro.observe(el);
    return () => { window.removeEventListener('resize', updateChipsScroll); ro?.disconnect(); };
  }, [data.categories.length]);
  // 카테고리 관리 창을 닫으면 수정 중이던 내용은 버리고 추가 모드로 돌아갑니다.
  useEffect(() => { if (modal !== 'categories') resetCategoryForm(); }, [modal]);
  useEffect(() => {
    document.body.dataset.theme = theme;
    try { localStorage.setItem(themeKey, theme); } catch { /* 저장하지 못해도 현재 화면의 테마는 유지합니다. */ }
  }, [theme]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setModal(null); setError(''); setMenuOpen(false); } };
    const onClick = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onClick); };
  }, []);

  // 변경 요청이 성공하면 true를 돌려줍니다. 이후 목록 갱신만 실패하면 변경은 완료된 것으로 처리하고
  // 다시 불러오기 안내를 띄웁니다. 변경 요청은 자동으로 다시 보내지 않습니다.
  // 안내와 다시 불러오기 버튼이 창에 가려지지 않도록 열린 창은 닫습니다.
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

  const isAll = selected === ALL && data.categories.length > 1;
  const category = isAll ? null : data.categories.find(c => c.id === selected) ?? null;
  const categoryIndex = category ? data.categories.findIndex(c => c.id === category.id) : -1;
  const hasView = isAll || category !== null;
  const categoryById = new Map(data.categories.map(c => [c.id, c]));
  // 같은 날짜의 기록은 최근 추가한 항목이 위에 오도록 정렬합니다.
  const records = data.records
    .map((record, index) => ({ record, index }))
    .filter(({ record }) => isAll || record.category === selected)
    .sort((a, b) => b.record.date.localeCompare(a.record.date) || b.index - a.index)
    .map(({ record }) => record);
  const total = records.reduce((sum, r) => sum + r.amount, 0);
  const grandTotal = data.records.reduce((sum, r) => sum + r.amount, 0);
  const categoryTotals = data.records.reduce<Record<string, number>>((acc, r) => {
    acc[r.category] = (acc[r.category] ?? 0) + r.amount;
    return acc;
  }, {});
  const now = seoulToday();
  const currentYear = Number(now.slice(0, 4));
  const thisMonth = monthKey(now);
  const currentRecords = records.filter(r => monthKey(r.date) === thisMonth);
  const currentTotal = currentRecords.reduce((sum, r) => sum + r.amount, 0);
  const lastMonth = shiftMonth(thisMonth, -1);
  const lastTotal = records.filter(r => monthKey(r.date) === lastMonth).reduce((sum, r) => sum + r.amount, 0);
  const diff = currentTotal - lastTotal;
  const diffText = diff === 0 ? '지난달과 같아요' : `지난달보다 ${money(Math.abs(diff))} ${diff > 0 ? '더' : '덜'}`;
  const recentMonths = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5, 7)) - 1 - i, 1));
    return d.toISOString().slice(0, 7);
  });
  const average = Math.round(records.filter(r => recentMonths.includes(monthKey(r.date)))
    .reduce((sum, r) => sum + r.amount, 0) / 6);
  const trimmedQuery = query.trim();
  const isSearching = trimmedQuery !== '';
  const monthRecords = records.filter(r => monthKey(r.date) === viewMonth);
  const shownRecords = isSearching
    ? records.filter(r => r.name.toLowerCase().includes(trimmedQuery.toLowerCase()))
    : (day ? monthRecords.filter(r => r.date === day) : monthRecords);
  const shownTotal = shownRecords.reduce((sum, r) => sum + r.amount, 0);
  const shownLabel = isSearching ? `‘${trimmedQuery}’ 검색 결과`
    : (day ? formatDayLabel(day, currentYear) : `${formatMonthLabel(viewMonth, currentYear)} 전체`);

  const pickMonth = (month: string) => { setViewMonth(month); setDay(null); };
  const pickCategory = (id: string) => { setSelected(id); setDay(null); };

  const closeModal = () => { setModal(null); setError(''); };
  const openCategories = () => { setError(''); setModal('categories'); };

  function openRecord(record: ExpenseRecord | null = null) {
    setError('');
    setEditing(record);
    const defaultCategory = isAll ? (data.categories[0]?.id ?? '') : selected;
    setForm(record ? { category: record.category, name: record.name, amount: record.amount, date: record.date }
      : { category: defaultCategory, name: '', amount: 0, date: day ?? seoulToday() });
    setModal('record');
  }

  function applyShopPreset(preset: ShopPreset) {
    const matched = data.categories.find(c => preset.keywords.some(k => c.name.toLowerCase().includes(k.toLowerCase())));
    setForm(prev => ({
      ...prev,
      name: preset.name,
      amount: preset.amount,
      category: matched?.id ?? prev.category,
    }));
  }

  async function applyEndfieldPreset() {
    await run(() => api.restore({ categories: endfieldCategories, records: [] }), '엔드필드 기본 카테고리를 준비했어요');
  }

  function handleAmountChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const raw = input.value;
    const caret = input.selectionStart ?? raw.length;
    const digitsBeforeCaret = raw.slice(0, caret).replace(/\D/g, '').length;
    const digits = raw.replace(/\D/g, '').slice(0, 12);
    const nextAmount = digits ? Number(digits) : 0;
    setForm(prev => ({ ...prev, amount: nextAmount }));
    const formatted = nextAmount ? won(nextAmount) : '';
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

  async function saveRecord(event: FormEvent) {
    event.preventDefault();
    if (!form.name.trim() || !Number.isSafeInteger(form.amount) || form.amount <= 0 || !form.date) {
      setError('항목명, 0원보다 큰 정수 금액, 날짜를 입력해 주세요'); return;
    }
    if (form.amount > MAX_AMOUNT) {
      setError('금액은 1원부터 10억 원까지 입력해 주세요'); return;
    }
    const savedMonth = monthKey(form.date);
    const movedCategory = !isAll && form.category !== selected;
    const targetCatName = categoryById.get(form.category)?.name;
    const toastMsg = editing
      ? (movedCategory && targetCatName ? `‘${targetCatName}’ 카테고리로 이동했어요` : '기록을 수정했어요')
      : '기록을 추가했어요';
    if (await run(() => editing ? api.updateRecord(editing.id, { ...form, name: form.name.trim() })
      : api.addRecord({ ...form, name: form.name.trim() }), toastMsg)) {
      if (movedCategory) setSelected(form.category);
      if (savedMonth !== viewMonth) { setViewMonth(savedMonth); setDay(null); }
      else if (day && day !== form.date) setDay(null);
      if (trimmedQuery && !form.name.trim().toLowerCase().includes(trimmedQuery.toLowerCase())) setQuery('');
      closeModal();
    }
  }

  async function deleteRecord(record: ExpenseRecord) {
    if (!window.confirm('이 기록을 삭제하시겠습니까?')) return;
    if (await run(() => api.deleteRecord(record.id), '기록을 삭제했어요')) closeModal();
  }

  function resetCategoryForm() { setEditingCat(null); setCatName(''); setCatIcon(ICONS[0]); }

  function startEditCategory(item: Category) {
    setError('');
    setEditingCat(item); setCatName(item.name); setCatIcon(item.icon);
    setTimeout(() => catNameRef.current?.focus(), 0);
  }

  // 같은 폼으로 새 카테고리 추가와 기존 카테고리 수정을 함께 처리합니다.
  async function saveCategory(event: FormEvent) {
    event.preventDefault();
    if (!catName.trim()) { setError('카테고리 이름을 입력해 주세요'); return; }
    if (editingCat) {
      const target = editingCat;
      if (await run(() => api.updateCategory(target.id, catName.trim(), catIcon), '카테고리를 수정했어요')) resetCategoryForm();
      return;
    }
    let created: Category | undefined;
    if (await run(async () => { created = await api.addCategory(catName.trim(), catIcon); }, '카테고리를 추가했어요')) {
      resetCategoryForm();
      if (created) setSelected(created.id);
      closeModal();
    }
  }

  async function deleteCategory(item: Category) {
    const count = data.records.filter(r => r.category === item.id).length;
    if (!window.confirm(count ? `이 카테고리의 기록 ${count}건도 함께 삭제됩니다. 계속하시겠습니까?`
      : '이 카테고리를 삭제하시겠습니까?')) return;
    if (await run(() => api.deleteCategory(item.id), '카테고리를 삭제했어요') && editingCat?.id === item.id) resetCategoryForm();
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `spendlog_backup_${seoulToday().replaceAll('-', '')}.json`;
    link.click(); URL.revokeObjectURL(url);
  }

  async function importData(file?: File) {
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object' || !('categories' in parsed) || !('records' in parsed)
        || !Array.isArray(parsed.categories) || !Array.isArray(parsed.records)) throw new Error('올바른 백업 파일이 아닙니다');
      if (!window.confirm('현재 데이터가 백업 파일의 데이터로 교체됩니다. 계속하시겠습니까?')) return;
      if (await run(() => api.restore(parsed as SpendlogData), '백업 데이터를 복원했어요')) setModal(null);
    } catch (e) { setError(e instanceof Error ? e.message : '파일을 읽지 못했습니다'); }
    finally { if (fileRef.current) fileRef.current.value = ''; }
  }

  const menuAction = (action: () => void) => () => { setMenuOpen(false); action(); };

  return <div id="app">
    <header className="topbar">
      <div className="topbar-row">
        <div className="wordmark">
          <span className="wordmark-mark" aria-hidden="true" />
          <span className="wordmark-brand">ENDFIELD</span>
          <span className="wordmark-sep" aria-hidden="true">//</span>
          <span className="wordmark-sub">SPENDLOG</span>
        </div>
        <div className="topbar-tools">
          <button className="icon-btn" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            aria-label={theme === 'light' ? '다크 모드로 전환' : '라이트 모드로 전환'}>
            <Icon name={theme === 'light' ? 'ti-moon' : 'ti-sun'} /></button>
          <div className="menu" ref={menuRef}>
            <button className="icon-btn" onClick={() => setMenuOpen(v => !v)} aria-label="메뉴"
              aria-haspopup="menu" aria-expanded={menuOpen}><Icon name="ti-menu-2" /></button>
            {menuOpen && <div className="menu-panel" role="menu">
              <button role="menuitem" onClick={menuAction(openCategories)}><Icon name="ti-category" />카테고리 관리</button>
              <button role="menuitem" onClick={menuAction(exportData)} disabled={loadError !== ''}><Icon name="ti-download" />데이터 백업</button>
              <button role="menuitem" onClick={menuAction(() => fileRef.current?.click())} disabled={locked}><Icon name="ti-upload" />데이터 복원</button>
            </div>}
          </div>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={e => void importData(e.target.files?.[0])} />
        </div>
      </div>
    </header>

    <main id="main">
      {loadError && <div className="error-banner" role="alert">{loadError}
        <button className="error-action" onClick={() => void reload()} disabled={busy}>다시 불러오기</button></div>}
      {!modal && error && <div className="error-banner" role="alert">{error}<button type="button" onClick={() => setError('')} aria-label="오류 닫기">×</button></div>}
      {data.categories.length > 0 && <div className={`chips-wrap ${chipsScroll.left ? 'has-left' : ''} ${chipsScroll.right ? 'has-right' : ''}`}>
        {chipsScroll.left && <button className="chips-scroll-btn left" type="button" onClick={() => scrollChips(-240)} aria-label="이전 카테고리 보기">
          <Icon name="ti-chevron-left" /></button>}
        <nav className="chips" ref={chipsRef} onScroll={updateChipsScroll} aria-label="카테고리">
          {data.categories.length > 1 && <button className={`chip ${isAll ? 'active' : ''}`}
            aria-current={isAll ? 'page' : undefined} onClick={() => pickCategory(ALL)}>
            <span className="chip-top">
              <span className="chip-head"><Icon name="ti-layout-grid" /><span className="chip-name">전체</span></span>
              <span className="chip-idx" aria-hidden="true">ALL</span>
            </span>
            <span className="chip-total">{money(grandTotal)}</span></button>}
          {data.categories.map((c, idx) => <button key={c.id} className={`chip ${selected === c.id ? 'active' : ''}`}
            aria-current={selected === c.id ? 'page' : undefined} onClick={() => pickCategory(c.id)}>
            <span className="chip-top">
              <span className="chip-head"><Icon name={c.icon} /><span className="chip-name">{c.name}</span></span>
              <span className="chip-idx" aria-hidden="true">{String(idx + 1).padStart(2, '0')}</span>
            </span>
            <span className="chip-total">{money(categoryTotals[c.id] ?? 0)}</span></button>)}
          <button className="chip chip-add" onClick={openCategories} disabled={locked} aria-label="카테고리 추가"><Icon name="ti-plus" /></button>
        </nav>
        {chipsScroll.right && <button className="chips-scroll-btn right" type="button" onClick={() => scrollChips(240)} aria-label="다음 카테고리 보기">
          <Icon name="ti-chevron-right" /></button>}
      </div>}
      {hasView ? <div className="layout"><div className="overview">
        <section className="hero">
          <div className="hero-head">
            <div className="hero-title-group">
              <span className="hero-kicker" aria-hidden="true">{isAll ? 'AIC LOG // ALL SECTORS' : `SECTOR ${String(categoryIndex + 1).padStart(2, '0')} // LOG`}</span>
              <h1 className="hero-title">{isAll ? '지금까지 쓴 돈' : `지금까지 ${category!.name}에 쓴 돈`}</h1>
            </div>
            <button className="btn btn-primary add-btn" onClick={() => openRecord()} disabled={locked}><Icon name="ti-plus" />기록 추가</button>
          </div>
          <p className="hero-total"><span className="hero-num">{won(total)}</span><span className="hero-unit">원</span></p>
          <dl className="stats">
            <div><dt>이번 달</dt><dd>{money(currentTotal)}</dd><span className="stat-note">{diffText}</span></div>
            <div><dt>월 평균</dt><dd>{money(average)}</dd><span className="stat-note">최근 6개월</span></div>
            <div><dt>기록</dt><dd>{records.length}건</dd></div>
          </dl>
        </section>

        <MonthBars records={records} active={viewMonth} onPick={pickMonth} />
        <CategoryShare categories={data.categories} records={data.records} month={viewMonth} selected={isAll ? '' : selected} onPick={pickCategory} />
      </div>

      <div className="detail">
        <Calendar records={records} month={viewMonth} day={day} onMonth={pickMonth} onDay={setDay} />

        <section className="ledger" aria-label="기록 내역">
          {records.length > 0 && <div className="ledger-search">
            <Icon name="ti-search" />
            <input type="search" value={query} onChange={e => setQuery(e.target.value)}
              placeholder="결제 항목명 검색" aria-label="항목명 검색" />
            {query && <button type="button" className="ledger-search-clear" onClick={() => setQuery('')} aria-label="검색어 지우기">×</button>}
          </div>}
          <div className="ledger-head">
            <span className="ledger-label">{shownLabel}<span className="month-count">{shownRecords.length}건</span></span>
            {!isSearching && day && <button className="ledger-clear" onClick={() => setDay(null)}>월 전체 보기</button>}
            <span className="month-total">{money(shownTotal)}</span>
          </div>
          {!shownRecords.length ? <div className="empty-state">
            <p>{isSearching ? `‘${trimmedQuery}’에 맞는 기록이 없어요.`
              : (records.length ? (day ? '이날은 기록이 없어요.' : '이 달엔 기록이 없어요.') : '아직 기록이 없어요. 첫 지출을 적어 보세요.')}</p>
            {isSearching
              ? <button className="btn btn-outline" onClick={() => setQuery('')}>검색 초기화</button>
              : <button className="btn btn-outline" onClick={() => openRecord()} disabled={locked}><Icon name="ti-plus" />기록 추가</button>}</div>
            : <ul className="month-items">{shownRecords.map(record => {
              const recCat = isAll ? categoryById.get(record.category) : undefined;
              return <li key={record.id}>
                <button className={`tx-item ${isSearching ? 'searching' : ''}`} onClick={() => openRecord(record)} aria-label={`${record.name} 수정`}>
                  <span className="tx-date">
                    <span className="tx-day">{isSearching ? formatShortDate(record.date, currentYear) : Number(record.date.slice(8))}</span>
                    {weekday(record.date)}
                  </span>
                  <span className="tx-main">
                    <span className="tx-name">{record.name}</span>
                    {recCat && <span className="tx-cat"><Icon name={recCat.icon} />{recCat.name}</span>}
                  </span>
                  <span className="tx-amount">{money(record.amount)}</span>
                </button>
              </li>;
            })}</ul>}
        </section>
      </div></div> : <div className="empty-state first-use">
        <span className="hero-kicker" aria-hidden="true">ENDFIELD // EXPENSE TERMINAL</span>
        <p className="first-use-title">엔드필드 과금 기록을 시작할까요?</p>
        <p>월정액·프로토콜 통행증·패키지·오리지늄 충전 내역을 한눈에 관리합니다.</p>
        <div className="first-use-actions">
          <button className="btn btn-primary" onClick={() => void applyEndfieldPreset()} disabled={locked}><Icon name="ti-sparkles" />엔드필드 기본 세트로 시작</button>
          <button className="btn btn-outline" onClick={openCategories} disabled={locked}><Icon name="ti-plus" />카테고리 만들기</button>
          <button className="btn btn-outline" onClick={() => fileRef.current?.click()} disabled={locked}><Icon name="ti-upload" />백업 불러오기</button>
        </div></div>}
    </main>

    {toast && <div className="toast" role="status" aria-live="polite">{toast}</div>}

    {modal && <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) closeModal(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={modal === 'record' ? '기록 편집' : '카테고리 관리'}>
        {modal === 'record' ? <form onSubmit={e => void saveRecord(e)}>
          <h2 className="modal-title">{editing ? '기록 수정' : '기록 추가'}</h2>
          {error && <div className="error-banner modal-error" role="alert">{error}<button type="button" onClick={() => setError('')} aria-label="오류 닫기">×</button></div>}
          {!editing && <div className="form-group">
            <span className="form-label">빠른 선택 <span className="form-label-code">SHOP PRESET</span></span>
            <div className="preset-grid">
              {shopPresets.map(preset => <button key={preset.name} type="button"
                className={`preset-btn ${form.name === preset.name && form.amount === preset.amount ? 'active' : ''}`}
                onClick={() => applyShopPreset(preset)}>
                <span className="preset-name">{preset.label}</span>
                <span className="preset-price">{money(preset.amount)}</span>
              </button>)}
            </div>
          </div>}
          <div className="form-group"><label className="form-label" htmlFor="record-amount">금액 (원)</label>
            <input className="form-input form-amount" id="record-amount" type="text" inputMode="numeric" autoComplete="off"
              required placeholder="0" autoFocus={!editing} value={form.amount ? won(form.amount) : ''}
              onChange={handleAmountChange} /></div>
          <div className="form-group"><label className="form-label" htmlFor="record-name">항목명</label>
            <input className="form-input" id="record-name" maxLength={120} required placeholder="예: 월정액, 프로토콜 통행증, 오리지늄 1트럭"
              value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></div>
          <div className="form-row">
            <div className="form-group"><label className="form-label" htmlFor="record-category">카테고리</label>
              <select className="form-input" id="record-category" value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
                {data.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            <div className="form-group"><label className="form-label" htmlFor="record-date">날짜</label>
              <input className="form-input" id="record-date" type="date" min={MIN_DATE} max={now} required value={form.date}
                onChange={e => setForm({ ...form, date: e.target.value })} /></div>
          </div>
          <div className="modal-actions">{editing && <button className="btn btn-text-danger modal-delete" type="button" onClick={() => void deleteRecord(editing)} disabled={locked}>삭제</button>}
            <button className="btn btn-outline" type="button" onClick={closeModal}>취소</button>
            <button className="btn btn-primary" type="submit" disabled={locked}>저장</button></div>
        </form> : <>
          <h2 className="modal-title">카테고리 관리</h2>
          {error && <div className="error-banner modal-error" role="alert">{error}<button type="button" onClick={() => setError('')} aria-label="오류 닫기">×</button></div>}
          {data.categories.length > 0 && <ul className="cat-list">{data.categories.map(c => <li
            className={`cat-item ${editingCat?.id === c.id ? 'editing' : ''}`} key={c.id}>
            <Icon name={c.icon} />
            <span className="cat-item-name">{c.name}</span><span className="cat-item-count">{data.records.filter(r => r.category === c.id).length}건</span>
            <button className="icon-btn" aria-label={`${c.name} 수정`} aria-pressed={editingCat?.id === c.id}
              onClick={() => startEditCategory(c)} disabled={locked}><Icon name="ti-pencil" /></button>
            <button className="icon-btn del" aria-label={`${c.name} 삭제`} onClick={() => void deleteCategory(c)} disabled={locked}><Icon name="ti-trash" /></button>
          </li>)}</ul>}
          <form className="category-form" onSubmit={e => void saveCategory(e)}>
            <h3 className="category-form-title">{editingCat ? `‘${editingCat.name}’ 수정` : '새 카테고리'}</h3>
            {editingCat && <p className="category-form-note">이름과 아이콘만 바뀌고 기록은 그대로 남아요.</p>}
            <div className="form-group"><label className="form-label" htmlFor="category-name">이름</label>
              <input ref={catNameRef} className="form-input" id="category-name" maxLength={120} required placeholder="예: 월정액, 패키지, 무기고"
                value={catName} onChange={e => setCatName(e.target.value)} /></div>
            <div className="form-group"><span className="form-label">아이콘</span><div className="icon-grid">
              {ICONS.map(icon => <button className={`icon-opt ${catIcon === icon ? 'selected' : ''}`} key={icon}
                type="button" aria-label={iconLabels[icon] ?? icon} aria-pressed={catIcon === icon} onClick={() => setCatIcon(icon)}><Icon name={icon} /></button>)}
            </div></div>
            <div className="modal-actions">{editingCat
              ? <button className="btn btn-outline" type="button" onClick={() => { resetCategoryForm(); setError(''); }}>수정 취소</button>
              : <button className="btn btn-outline" type="button" onClick={closeModal}>닫기</button>}
              <button className="btn btn-primary" type="submit" disabled={locked}>{editingCat ? '저장' : '추가'}</button></div>
          </form>
        </>}
      </div>
    </div>}
  </div>;
}
