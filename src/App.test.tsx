import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { api, ApiError, DEFAULT_BILLING_PRESETS, DEFAULT_GOODS_PRESETS, seoulToday, STORAGE_KEY, type EndfieldData, type SpendEntry } from './api';

const today = seoulToday();
const sampleEntry: SpendEntry = { id: 'e1', section: 'billing', type: 'pack', name: '헤드헌팅 조합', amount: 20000, date: today, note: '레바테인 픽업' };
const initial: EndfieldData = {
  monthlyCap: null,
  goodsMonthlyCap: null,
  billingPresets: DEFAULT_BILLING_PRESETS.map(p => ({ ...p })),
  goodsPresets: DEFAULT_GOODS_PRESETS.map(p => ({ ...p })),
  entries: [sampleEntry],
};

function stubStorage() {
  const values = new Map<string, string>();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('서버 요청을 보내면 안 됩니다'); }));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  });
  return values;
}

type Call = { method: string; name: string };
const methods = {
  addEntry: 'POST', updateEntry: 'PUT', deleteEntry: 'DELETE',
  addPreset: 'POST', updatePreset: 'PUT', deletePreset: 'DELETE', reorderPresets: 'PUT',
  setMonthlyCap: 'PUT', restore: 'PUT',
} as const;

function stubServer(options: { get: ('current' | Error)[]; mutation?: (call: Call) => unknown }) {
  const calls: Call[] = [];
  vi.spyOn(api, 'data').mockImplementation(async () => {
    calls.push({ method: 'GET', name: 'data' });
    const next = options.get.shift();
    if (next instanceof Error) throw next;
    return structuredClone(initial);
  });
  for (const [name, method] of Object.entries(methods)) {
    vi.spyOn(api, name as keyof typeof methods).mockImplementation((async () => {
      const call = { method, name };
      calls.push(call);
      const result = options.mutation?.(call);
      if (result instanceof Error) throw result;
      return result;
    }) as never);
  }
  const count = (method: string) => calls.filter(c => c.method === method).length;
  return { calls, count };
}

beforeEach(() => {
  stubStorage();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Separate 과금 / 굿즈 sections and settlements', () => {
  it('separates billing and goods settlements, tabs, quick decks, and caps completely', async () => {
    const values = stubStorage();
    values.set(STORAGE_KEY, JSON.stringify({
      version: 1,
      monthlyCap: 100_000,
      goodsMonthlyCap: 50_000,
      entries: [
        { id: 'b1', section: 'billing', type: 'originium', name: '오리지늄 1트럭', amount: 93000, date: today },
        { id: 'g1', section: 'goods', type: 'acrylic', name: '관리자 아크릴 스탠드', amount: 22000, date: today, note: '공식 스토어' },
      ],
    }));

    render(<App />);
    // 1) 과금 탭: 과금만 결산 (93,000원), 굿즈 기록 미노출
    expect(await screen.findByRole('heading', { name: '엔드필드 누적 과금' })).toBeTruthy();
    const heroBilling = screen.getByLabelText('과금 결산 요약');
    expect(within(heroBilling).getByText('93,000')).toBeTruthy();
    expect(within(heroBilling).getByText('≈ 1.0 트럭')).toBeTruthy();
    expect(within(heroBilling).getByText('93,000원 / 100,000원 (93%)')).toBeTruthy();
    expect(screen.getByRole('button', { name: '오리지늄 1트럭 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '관리자 아크릴 스탠드 수정' })).toBeNull();

    // 상단 섹터 탭에 각 섹션별 별도 합계 표시
    const sectorNav = screen.getByLabelText('지출 분류');
    expect(within(sectorNav).getByRole('button', { name: /과금/ }).textContent).toContain('93,000원');
    expect(within(sectorNav).getByRole('button', { name: /굿즈/ }).textContent).toContain('22,000원');

    // 2) 굿즈 탭 전환: 굿즈만 별도 결산 (22,000원), 트럭/과금 미노출, 굿즈 한도 독립 적용
    fireEvent.click(within(sectorNav).getByRole('button', { name: /굿즈/ }));
    expect(screen.getByRole('heading', { name: '엔드필드 누적 굿즈' })).toBeTruthy();
    const heroGoods = screen.getByLabelText('굿즈 결산 요약');
    expect(within(heroGoods).getByText('22,000')).toBeTruthy();
    expect(within(heroGoods).getByText('GOODS · 1건')).toBeTruthy();
    expect(within(heroGoods).getByText('22,000원 / 50,000원 (44%)')).toBeTruthy();
    expect(screen.queryByText(/트럭/)).toBeNull();
    expect(screen.getByRole('button', { name: '관리자 아크릴 스탠드 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '오리지늄 1트럭 수정' })).toBeNull();

    // 굿즈 빠른 기록으로 새 굿즈 추가 → 굿즈 결산만 증가 (과금은 93,000원 그대로)
    const quickGoods = screen.getByLabelText('굿즈 현황 및 빠른 기록');
    fireEvent.click(within(quickGoods).getByRole('button', { name: /피규어/ }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('금액 (원)'), { target: { value: '40000' } });
    fireEvent.change(within(dialog).getByLabelText('항목명'), { target: { value: '엔드필드 피규어' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));

    expect(await screen.findByRole('button', { name: '엔드필드 피규어 수정' })).toBeTruthy();
    expect(within(sectorNav).getByRole('button', { name: /굿즈/ }).textContent).toContain('62,000원');
    expect(within(sectorNav).getByRole('button', { name: /과금/ }).textContent).toContain('93,000원');
    // 굿즈 한도 50,000원 초과 배지 표시
    expect(within(screen.getByLabelText('굿즈 결산 요약')).getByText('초과')).toBeTruthy();
  });

  it('allows moving an entry between 과금 and 굿즈 in the edit modal', async () => {
    const values = stubStorage();
    values.set(STORAGE_KEY, JSON.stringify({
      version: 1,
      monthlyCap: null,
      goodsMonthlyCap: null,
      entries: [
        { id: 'x1', section: 'billing', type: 'other', name: '오프라인 포스터', amount: 15000, date: today },
      ],
    }));

    render(<App />);
    await screen.findByRole('button', { name: '오프라인 포스터 수정' });

    fireEvent.click(screen.getByRole('button', { name: '오프라인 포스터 수정' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '굿즈' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));

    expect(await screen.findByText('‘굿즈’ 탭으로 이동했어요')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '엔드필드 누적 굿즈' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '오프라인 포스터 수정' })).toBeTruthy();
    const sectorNav = screen.getByLabelText('지출 분류');
    expect(within(sectorNav).getByRole('button', { name: /과금/ }).textContent).toContain('0원');
    expect(within(sectorNav).getByRole('button', { name: /굿즈/ }).textContent).toContain('15,000원');
  });

  it('allows adding, editing, and deleting goods quick presets with optional default price', async () => {
    render(<App />);
    const sectorNav = await screen.findByLabelText('지출 분류');
    fireEvent.click(within(sectorNav).getByRole('button', { name: /굿즈/ }));

    const quickGoods = screen.getByLabelText('굿즈 현황 및 빠른 기록');
    fireEvent.click(within(quickGoods).getByRole('button', { name: '편집' }));

    const dialog = screen.getByRole('dialog');
    // 1) 새 굿즈 빠른 기록 추가 (기본 금액 포함)
    fireEvent.click(within(dialog).getByRole('button', { name: '도서·음반' }));
    fireEvent.change(within(dialog).getByLabelText('이름'), { target: { value: '공식 설정집' } });
    fireEvent.change(within(dialog).getByLabelText('기본 금액 (선택)'), { target: { value: '45000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '추가' }));
    expect(await screen.findByText('빠른 기록을 추가했어요')).toBeTruthy();

    // 2) 기존 빠른 기록 수정
    fireEvent.click(within(dialog).getByRole('button', { name: '피규어 수정' }));
    fireEvent.change(within(dialog).getByLabelText('이름'), { target: { value: '스케일 피규어' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    expect(await screen.findByText('빠른 기록을 수정했어요')).toBeTruthy();

    // 3) 기존 빠른 기록 삭제
    fireEvent.click(within(dialog).getByRole('button', { name: '의류 / 잡화 삭제' }));
    expect(await screen.findByText('빠른 기록을 삭제했어요')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: '닫기' }));

    // 변경사항이 굿즈 빠른 기록 그리드에 즉시 반영되고, 기본 금액이 설정된 프리셋 클릭 시 금액까지 자동 입력
    expect(within(quickGoods).queryByRole('button', { name: /의류 \/ 잡화/ })).toBeNull();
    expect(within(quickGoods).getByRole('button', { name: /스케일 피규어/ })).toBeTruthy();

    fireEvent.click(within(quickGoods).getByRole('button', { name: /공식 설정집/ }));
    const entryDialog = screen.getByRole('dialog');
    expect((within(entryDialog).getByLabelText('항목명') as HTMLInputElement).value).toBe('공식 설정집');
    expect((within(entryDialog).getByLabelText('금액 (원)') as HTMLInputElement).value).toBe('45,000');
  });

  it('allows editing and deleting existing default presets on the 과금 tab as well', async () => {
    render(<App />);
    const quickStore = await screen.findByLabelText('상점 빠른 기록');
    fireEvent.click(within(quickStore).getByRole('button', { name: '편집' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: '과금 빠른 기록 관리' })).toBeTruthy();

    // 기존 기본 항목 '월정액' 수정
    fireEvent.click(within(dialog).getByRole('button', { name: '월정액 수정' }));
    fireEvent.change(within(dialog).getByLabelText('이름'), { target: { value: '월정액 (공식)' } });
    fireEvent.change(within(dialog).getByLabelText('기본 금액 (선택)'), { target: { value: '5500' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    expect(await screen.findByText('빠른 기록을 수정했어요')).toBeTruthy();

    // 기존 기본 항목 '장비 특가 패키지' 삭제
    fireEvent.click(within(dialog).getByRole('button', { name: '장비 특가 패키지 삭제' }));
    expect(await screen.findByText('빠른 기록을 삭제했어요')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('button', { name: '닫기' }));

    expect(within(quickStore).queryByRole('button', { name: /장비 특가 패키지/ })).toBeNull();
    fireEvent.click(within(quickStore).getByRole('button', { name: /월정액 \(공식\)/ }));
    const entryDialog = screen.getByRole('dialog');
    expect((within(entryDialog).getByLabelText('항목명') as HTMLInputElement).value).toBe('월정액 (공식)');
    expect((within(entryDialog).getByLabelText('금액 (원)') as HTMLInputElement).value).toBe('5,500');
  });
});

describe('Endfield Billing Terminal core workflows', () => {
  it('includes monthly pass and protocol pass inside unified quick store and logs them cleanly', async () => {
    render(<App />);
    const quickStore = await screen.findByLabelText('상점 빠른 기록');
    expect(screen.queryByText('이번 달 고정 과금')).toBeNull();
    // 영문 코드(SUB/PASS) 대신 로그와 동일한 색상 한국어 유형 배지 표시
    expect(within(quickStore).queryByText('SUB')).toBeNull();
    expect(within(quickStore).queryByText('PASS')).toBeNull();
    expect(quickStore.querySelector('.store-badge.type-tag-monthly')?.textContent).toBe('월정액');
    expect(quickStore.querySelector('.store-badge.type-tag-pass')?.textContent).toBe('패스');
    expect(quickStore.querySelector('.store-badge.type-tag-originium')?.textContent).toBe('오리지늄');

    // 월정액 빠른 기록 클릭 → 5,900원 자동 입력 후 저장
    fireEvent.click(within(quickStore).getByRole('button', { name: /월정액/ }));
    let dialog = screen.getByRole('dialog');
    expect((within(dialog).getByLabelText('금액 (원)') as HTMLInputElement).value).toBe('5,900');
    expect((within(dialog).getByLabelText('항목명') as HTMLInputElement).value).toBe('월정액');
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('button', { name: '월정액 수정' })).toBeTruthy();

    // 패스 빠른 기록 클릭 → 12,000원 자동 입력 후 저장 (라벨이 '통행증'이 아닌 '패스')
    expect(screen.queryByText('통행증')).toBeNull();
    fireEvent.click(within(quickStore).getByRole('button', { name: /패스/ }));
    dialog = screen.getByRole('dialog');
    expect((within(dialog).getByLabelText('금액 (원)') as HTMLInputElement).value).toBe('12,000');
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('button', { name: '패스 수정' })).toBeTruthy();
    expect(screen.getByText('≈ 0.2 트럭')).toBeTruthy();
  });

  it('reorders quick presets via drag-and-drop on the dashboard and inside the preset modal', async () => {
    render(<App />);
    const quickStore = await screen.findByLabelText('상점 빠른 기록');

    // 1) 대시보드 빠른 기록에서 '오리지늄 1트럭'을 '월정액' 위로 드래그 앤 드롭
    const truckBtn = within(quickStore).getByRole('button', { name: /오리지늄 1트럭/ });
    const monthlyBtn = within(quickStore).getByRole('button', { name: /월정액/ });
    fireEvent.dragStart(truckBtn);
    fireEvent.dragOver(monthlyBtn);
    fireEvent.drop(monthlyBtn);
    fireEvent.dragEnd(truckBtn);

    await waitFor(() => {
      const names = Array.from(quickStore.querySelectorAll('.store-btn:not(.custom) .store-name')).map(el => el.textContent);
      expect(names[0]).toBe('오리지늄 1트럭');
      expect(names[1]).toBe('월정액');
    });

    // 2) 관리 모달 안에서도 드래그 앤 드롭과 방향키로 순서 변경
    fireEvent.click(within(quickStore).getByRole('button', { name: '편집' }));
    const dialog = screen.getByRole('dialog');
    const firstHandle = within(dialog).getByRole('button', { name: '오리지늄 1트럭 순서 이동' });
    fireEvent.keyDown(firstHandle, { key: 'ArrowDown' });

    await waitFor(() => {
      const modalNames = Array.from(dialog.querySelectorAll('.preset-item-name')).map(el => el.textContent);
      expect(modalNames[0]).toBe('월정액');
      expect(modalNames[1]).toBe('오리지늄 1트럭');
    });
  });

  it('opens quick store item prefilled, saves with pickup note, and filters by type and note', async () => {
    render(<App />);
    const quickStore = await screen.findByLabelText('상점 빠른 기록');

    fireEvent.click(within(quickStore).getByRole('button', { name: /오리지늄 1트럭/ }));
    const dialog = screen.getByRole('dialog');
    expect((within(dialog).getByLabelText('금액 (원)') as HTMLInputElement).value).toBe('93,000');
    expect((within(dialog).getByLabelText('항목명') as HTMLInputElement).value).toBe('오리지늄 1트럭');
    expect((within(dialog).getByLabelText('날짜') as HTMLInputElement).min).toBe('2000-01-01');
    expect((within(dialog).getByLabelText('날짜') as HTMLInputElement).max).toBe(today);

    fireEvent.change(within(dialog).getByLabelText(/픽업 \/ 메모/), { target: { value: '레바테인 픽업' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));

    expect(await screen.findByRole('button', { name: '오리지늄 1트럭 수정' })).toBeTruthy();
    expect(screen.getByText('#레바테인 픽업')).toBeTruthy();
    expect(screen.getByText('≈ 1.0 트럭')).toBeTruthy();

    // 월정액도 빠른 기록으로 추가
    fireEvent.click(within(quickStore).getByRole('button', { name: /월정액/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('button', { name: '월정액 수정' })).toBeTruthy();

    const filterGroup = screen.getByRole('group', { name: '결제 유형 필터' });
    fireEvent.click(within(filterGroup).getByRole('button', { name: '오리지늄' }));
    expect(screen.getByRole('button', { name: '오리지늄 1트럭 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '월정액 수정' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '필터 초기화' }));
    fireEvent.change(screen.getByLabelText('항목명·픽업 메모 검색'), { target: { value: '레바테인' } });
    expect(screen.getByRole('button', { name: '오리지늄 1트럭 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '월정액 수정' })).toBeNull();
  });

  it('keeps 월별/전체 기간 selection completely independent per tab and persists across reloads', async () => {
    const year = Number(today.slice(0, 4));
    const mon = Number(today.slice(5, 7));
    const prevDate = new Date(Date.UTC(year, mon - 2, 10)).toISOString().slice(0, 10);
    const prevYear = Number(prevDate.slice(0, 4));
    const prevMon = Number(prevDate.slice(5, 7));

    const values = stubStorage();
    values.set(STORAGE_KEY, JSON.stringify({
      version: 1,
      monthlyCap: null,
      goodsMonthlyCap: null,
      entries: [
        { id: 'b-now', section: 'billing', type: 'monthly', name: '이번 달 월정액', amount: 5900, date: today },
        { id: 'b-prev', section: 'billing', type: 'originium', name: '지난달 트럭', amount: 93000, date: prevDate },
        { id: 'g-now', section: 'goods', type: 'acrylic', name: '이번 달 스탠드', amount: 22000, date: today },
        { id: 'g-prev', section: 'goods', type: 'book', name: '지난달 아트북', amount: 45000, date: prevDate },
      ],
    }));

    render(<App />);
    const sectorNav = await screen.findByLabelText('지출 분류');
    const billingLog = screen.getByLabelText('결제 로그');

    // 1) 과금 탭에서 지난달(월별) 선택
    if (prevYear === year) {
      const grid = within(billingLog).getByRole('group', { name: `${year}년 월 선택` });
      fireEvent.click(within(grid).getByRole('button', { name: new RegExp(`${prevYear}년 ${prevMon}월`) }));
    } else {
      fireEvent.click(within(billingLog).getByRole('button', { name: '이전 연도' }));
    }
    expect(screen.getByRole('button', { name: '지난달 트럭 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이번 달 월정액 수정' })).toBeNull();

    // 2) 굿즈 탭으로 이동해 '전체 기간' 선택
    fireEvent.click(within(sectorNav).getByRole('button', { name: /굿즈/ }));
    const goodsLog = screen.getByLabelText('굿즈 구매 로그');
    fireEvent.click(within(goodsLog).getByRole('button', { name: '전체 기간' }));
    expect(screen.getByRole('button', { name: '이번 달 스탠드 수정' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '지난달 아트북 수정' })).toBeTruthy();

    // 3) 과금 탭으로 돌아오면 여전히 '월별(지난달)'이 그대로 유지됨
    fireEvent.click(within(sectorNav).getByRole('button', { name: /과금/ }));
    expect(screen.getByRole('button', { name: '지난달 트럭 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이번 달 월정액 수정' })).toBeNull();

    // 4) 새로고침(재마운트) 후에도 과금=지난달, 굿즈=전체 기간이 그대로 복원됨
    cleanup();
    render(<App />);
    expect(await screen.findByRole('button', { name: '지난달 트럭 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이번 달 월정액 수정' })).toBeNull();

    fireEvent.click(within(screen.getByLabelText('지출 분류')).getByRole('button', { name: /굿즈/ }));
    expect(screen.getByRole('button', { name: '이번 달 스탠드 수정' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '지난달 아트북 수정' })).toBeTruthy();
  });

  it('switches between 월별 (1-12월 grid) and 전체 기간, supports year navigation and cross-month search', async () => {
    const year = Number(today.slice(0, 4));
    const mon = Number(today.slice(5, 7));
    const prevDate = new Date(Date.UTC(year, mon - 2, 10)).toISOString().slice(0, 10);
    const prevYear = Number(prevDate.slice(0, 4));
    const prevMon = Number(prevDate.slice(5, 7));
    const olderYear = year - 1;
    const olderDate = `${olderYear}-03-15`;

    const values = stubStorage();
    values.set(STORAGE_KEY, JSON.stringify({
      version: 1,
      monthlyCap: null,
      goodsMonthlyCap: null,
      entries: [
        { id: 'e-now', section: 'billing', type: 'monthly', name: '이번 달 월정액', amount: 5900, date: today },
        { id: 'e-prev', section: 'billing', type: 'originium', name: '지난달 트럭', amount: 93000, date: prevDate, note: '지난 픽업' },
        { id: 'e-old', section: 'billing', type: 'pack', name: '작년 3월 패키지', amount: 20000, date: olderDate },
      ],
    }));

    render(<App />);
    const logPanel = await screen.findByLabelText('결제 로그');

    // 기본은 '월별' 모드 → 1~12월 버튼이 모두 보이고 이번 달 기록만 표시
    const monthGrid = within(logPanel).getByRole('group', { name: `${year}년 월 선택` });
    expect(within(monthGrid).getAllByRole('button')).toHaveLength(12);
    expect(screen.getByRole('button', { name: '이번 달 월정액 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '지난달 트럭 수정' })).toBeNull();

    // 1~12월 그리드에서 지난달을 바로 클릭해 이동
    if (prevYear === year) {
      fireEvent.click(within(monthGrid).getByRole('button', { name: new RegExp(`${prevYear}년 ${prevMon}월`) }));
    } else {
      fireEvent.click(within(logPanel).getByRole('button', { name: '이전 연도' }));
      const prevGrid = within(logPanel).getByRole('group', { name: `${prevYear}년 월 선택` });
      fireEvent.click(within(prevGrid).getByRole('button', { name: new RegExp(`${prevYear}년 ${prevMon}월`) }));
    }
    expect(screen.getByRole('button', { name: '지난달 트럭 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이번 달 월정액 수정' })).toBeNull();

    // 이전 연도 버튼 → 작년 3월 기록 확인
    if (prevYear === year) {
      fireEvent.click(within(logPanel).getByRole('button', { name: '이전 연도' }));
    }
    const olderGrid = within(logPanel).getByRole('group', { name: `${olderYear}년 월 선택` });
    fireEvent.click(within(olderGrid).getByRole('button', { name: new RegExp(`${olderYear}년 3월`) }));
    expect(screen.getByRole('button', { name: '작년 3월 패키지 수정' })).toBeTruthy();

    // '전체 기간' 클릭 → 1~12월 그리드는 숨겨지고 모든 달 기록이 그룹으로 표시
    fireEvent.click(within(logPanel).getByRole('button', { name: '전체 기간' }));
    expect(within(logPanel).queryByRole('group', { name: /년 월 선택/ })).toBeNull();
    expect(screen.getByRole('button', { name: '이번 달 월정액 수정' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '지난달 트럭 수정' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '작년 3월 패키지 수정' })).toBeTruthy();

    // '월별' 다시 클릭 → 1~12월 그리드 재표시, 검색은 전체 기간 대상 동작
    fireEvent.click(within(logPanel).getByRole('button', { name: '월별' }));
    expect(within(logPanel).getByRole('group', { name: /년 월 선택/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('항목명·픽업 메모 검색'), { target: { value: '지난 픽업' } });
    expect(screen.getByRole('button', { name: '지난달 트럭 수정' })).toBeTruthy();
  });
});

describe('error handling, stale reload recovery, and theme without storage', () => {
  it('shows validation/save errors inside the modal dialog and keeps formatted input', async () => {
    const server = stubServer({ get: ['current'], mutation: () => new ApiError('금액은 1원부터 10억 원까지 입력해 주세요', 400) });
    render(<App />);
    await screen.findByRole('button', { name: '헤드헌팅 조합 수정' });

    fireEvent.click(screen.getByRole('button', { name: '결제 기록' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('금액 (원)'), { target: { value: '30000' } });
    fireEvent.change(within(dialog).getByLabelText('항목명'), { target: { value: '조합 팩' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));

    expect(await within(dialog).findByText('금액은 1원부터 10억 원까지 입력해 주세요')).toBeTruthy();
    expect((within(dialog).getByLabelText('금액 (원)') as HTMLInputElement).value).toBe('30,000');
    expect(server.count('POST')).toBe(1);

    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    expect(screen.queryByText('금액은 1원부터 10억 원까지 입력해 주세요')).toBeNull();
  });

  it('closes modal on reload failure after mutation and only retries GET', async () => {
    const failure = new ApiError('브라우저 저장소에 접근할 수 없습니다', 503);
    const server = stubServer({ get: ['current', failure], mutation: () => undefined });
    render(<App />);
    await screen.findByRole('button', { name: '헤드헌팅 조합 수정' });

    fireEvent.click(screen.getByRole('button', { name: '헤드헌팅 조합 수정' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText(/변경 사항은 반영되었지만 목록을 새로 불러오지 못했습니다/)).toBeTruthy();
    for (const btn of screen.getAllByRole('button', { name: '결제 기록' })) {
      expect((btn as HTMLButtonElement).disabled).toBe(true);
    }

    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    await waitFor(() => expect(screen.queryByText(/변경 사항은 반영되었지만/)).toBeNull());
    expect(server.count('DELETE')).toBe(1);
    expect(server.count('GET')).toBe(3);
  });

  it('locks controls when storage is corrupted and preserves theme toggling when blocked', async () => {
    const values = stubStorage();
    values.set(STORAGE_KEY, '{corrupted');
    render(<App />);
    expect(await screen.findByText(/저장된 데이터가 손상되었거나/)).toBeTruthy();
    for (const btn of screen.getAllByRole('button', { name: '결제 기록' })) {
      expect((btn as HTMLButtonElement).disabled).toBe(true);
    }
    expect(values.get(STORAGE_KEY)).toBe('{corrupted');

    cleanup();
    const blocked = () => { throw new DOMException('blocked', 'SecurityError'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    stubServer({ get: ['current'] });
    render(<App />);
    await screen.findByRole('button', { name: '헤드헌팅 조합 수정' });

    expect(document.body.dataset.theme).toBe('light');
    fireEvent.click(screen.getByRole('button', { name: '다크 모드로 전환' }));
    expect(document.body.dataset.theme).toBe('dark');
  });
});
