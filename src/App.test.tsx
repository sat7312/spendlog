import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { api, ApiError, STORAGE_KEY, type SpendlogData } from './api';

const today = (() => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
})();
const category = { id: 'c1', name: '게임', icon: 'ti-device-gamepad-2' };
const record = { id: 'r1', category: 'c1', name: '스팀', amount: 52000, date: today };
const initial: SpendlogData = { categories: [category], records: [record] };

type Call = { method: string; name: string };
const methods = {
  addCategory: 'POST', addRecord: 'POST', updateCategory: 'PUT', updateRecord: 'PUT', restore: 'PUT',
  deleteCategory: 'DELETE', deleteRecord: 'DELETE',
} as const;

/**
 * 저장 계층(api)을 흉내 냅니다. api.data()는 get에 넣은 순서대로 응답하고(비면 current),
 * 변경 메서드는 mutation이 돌려준 값을 씁니다. Error를 돌려주면 그 오류로 실패합니다.
 * 호출은 예전 HTTP 메서드 이름(GET/POST/PUT/DELETE)으로 기록합니다.
 */
function stubServer(options: {
  get: ('current' | Error)[];
  mutation?: (call: Call) => unknown;
}) {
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

const failureText = '브라우저 저장소에 접근할 수 없습니다';
const failure = () => new ApiError(failureText, 503);
const staleText = /변경 사항은 반영되었지만 목록을 새로 불러오지 못했습니다/;

async function renderApp() {
  render(<App />);
  await screen.findByRole('button', { name: '스팀 수정' });
}

/** 재조회 실패 안내가 뜨고, 변경 버튼이 잠기고, 다시 불러오면 조회만 다시 하는지 확인합니다. */
async function expectStaleThenRecover(server: ReturnType<typeof stubServer>, method: string) {
  expect(await screen.findByText(staleText)).toBeTruthy();
  expect(screen.getByText(staleText).textContent).toContain(failureText);
  const addButton = screen.getAllByRole('button', { name: '기록 추가' })[0] as HTMLButtonElement;
  expect(addButton.disabled).toBe(true);
  expect(server.count(method)).toBe(1);

  const getsBefore = server.count('GET');
  fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
  await waitFor(() => expect(screen.queryByText(staleText)).toBeNull());
  expect(server.count('GET')).toBe(getsBefore + 1);
  expect(server.count(method)).toBe(1);
  expect(server.calls.filter(c => c.method !== 'GET')).toHaveLength(1);
  expect((screen.getAllByRole('button', { name: '기록 추가' })[0] as HTMLButtonElement).disabled).toBe(false);
}

/** Node 버전에 따라 전역 localStorage가 jsdom 것이 아닐 수 있어 메모리 저장소를 씁니다. */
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

beforeEach(() => {
  stubStorage();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('App when the change succeeds but reloading fails', () => {
  it('closes the form after creating a record and only retries GET', async () => {
    const server = stubServer({ get: ['current', failure()],
      mutation: () => ({ ...record, id: 'r2', name: '패키지', amount: 30000 }) });
    await renderApp();

    fireEvent.click(screen.getAllByRole('button', { name: '기록 추가' })[0]);
    fireEvent.change(screen.getByLabelText('금액 (원)'), { target: { value: '30000' } });
    fireEvent.change(screen.getByLabelText('항목명'), { target: { value: '패키지' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expectStaleThenRecover(server, 'POST');
  });

  it('closes the form after updating a record', async () => {
    const server = stubServer({ get: ['current', failure()], mutation: () => ({ ...record, name: '스팀 게임' }) });
    await renderApp();

    fireEvent.click(screen.getByRole('button', { name: '스팀 수정' }));
    fireEvent.change(screen.getByLabelText('항목명'), { target: { value: '스팀 게임' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expectStaleThenRecover(server, 'PUT');
  });

  it('closes the form after deleting a record', async () => {
    const server = stubServer({ get: ['current', failure()], mutation: () => undefined });
    await renderApp();

    fireEvent.click(screen.getByRole('button', { name: '스팀 수정' }));
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expectStaleThenRecover(server, 'DELETE');
  });

  it('closes the category manager after updating a category', async () => {
    const server = stubServer({ get: ['current', failure()], mutation: () => ({ ...category, name: '게임기' }) });
    await renderApp();

    fireEvent.click(screen.getByRole('button', { name: '메뉴' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '카테고리 관리' }));
    fireEvent.click(screen.getByRole('button', { name: '게임 수정' }));
    fireEvent.change(screen.getByLabelText('이름'), { target: { value: '게임기' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expectStaleThenRecover(server, 'PUT');
  });

  it('closes the category manager after deleting a category', async () => {
    const server = stubServer({ get: ['current', failure()], mutation: () => undefined });
    await renderApp();

    fireEvent.click(screen.getByRole('button', { name: '메뉴' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '카테고리 관리' }));
    fireEvent.click(screen.getByRole('button', { name: '게임 삭제' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expectStaleThenRecover(server, 'DELETE');
  });

  it('reports a restore as applied when reloading fails', async () => {
    const server = stubServer({ get: ['current', failure()], mutation: () => initial });
    await renderApp();

    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    const file = new File([JSON.stringify(initial)], 'backup.json', { type: 'application/json' });
    fireEvent.change(input, { target: { files: [file] } });

    await expectStaleThenRecover(server, 'PUT');
  });

  it('blocks further changes until reloading succeeds', async () => {
    const server = stubServer({ get: ['current', failure(), failure()],
      mutation: () => ({ ...record, name: '스팀 게임' }) });
    await renderApp();

    fireEvent.click(screen.getByRole('button', { name: '스팀 수정' }));
    fireEvent.change(screen.getByLabelText('항목명'), { target: { value: '스팀 게임' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText(staleText)).toBeTruthy();

    // 수정 창을 다시 열어도 저장·삭제는 잠겨 있습니다.
    fireEvent.click(screen.getByRole('button', { name: '스팀 수정' }));
    expect((screen.getByRole('button', { name: '저장' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '삭제' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '취소' }));

    // 다시 불러오기도 실패하면 잠금이 유지됩니다.
    fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByText(/데이터를 불러오지 못했습니다/)).toBeTruthy();
    expect((screen.getAllByRole('button', { name: '기록 추가' })[0] as HTMLButtonElement).disabled).toBe(true);
    expect(server.count('PUT')).toBe(1);
  });
});

describe('App when the change request fails', () => {
  it('keeps the form input and does not treat it as success', async () => {
    const server = stubServer({ get: ['current'], mutation: () => new ApiError('금액은 1원부터 10억 원까지 입력해 주세요', 400) });
    await renderApp();

    fireEvent.click(screen.getAllByRole('button', { name: '기록 추가' })[0]);
    fireEvent.change(screen.getByLabelText('금액 (원)'), { target: { value: '30000' } });
    fireEvent.change(screen.getByLabelText('항목명'), { target: { value: '패키지' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText('금액은 1원부터 10억 원까지 입력해 주세요')).toBeTruthy();
    expect((screen.getByLabelText('금액 (원)') as HTMLInputElement).value).toBe('30,000');
    expect((screen.getByLabelText('항목명') as HTMLInputElement).value).toBe('패키지');
    expect(screen.queryByText(staleText)).toBeNull();
    expect(server.count('POST')).toBe(1);
    expect(server.count('GET')).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.queryByText('금액은 1원부터 10억 원까지 입력해 주세요')).toBeNull();
  });

  it('shows category errors inside the modal dialog and clears on close', async () => {
    const server = stubServer({ get: ['current'], mutation: () => new ApiError('이미 있는 카테고리 이름입니다', 400) });
    await renderApp();

    fireEvent.click(screen.getByRole('button', { name: '카테고리 추가' }));
    fireEvent.change(screen.getByLabelText('이름'), { target: { value: '게임' } });
    fireEvent.click(screen.getByRole('button', { name: '추가' }));

    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText('이미 있는 카테고리 이름입니다')).toBeTruthy();
    expect(server.count('POST')).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('이미 있는 카테고리 이름입니다')).toBeNull();
  });
});

describe('App form formatting, bounds, empty bars, and lock consistency', () => {
  it('formats amount with commas, ignores non-digits, enforces date bounds, and blocks > 10억', async () => {
    const server = stubServer({ get: ['current'] });
    await renderApp();

    fireEvent.click(screen.getAllByRole('button', { name: '기록 추가' })[0]);
    const amountInput = screen.getByLabelText('금액 (원)') as HTMLInputElement;
    const dateInput = screen.getByLabelText('날짜') as HTMLInputElement;

    expect(dateInput.min).toBe('2000-01-01');
    expect(dateInput.max).toBe(today);

    fireEvent.change(amountInput, { target: { value: '1,500a000원' } });
    expect(amountInput.value).toBe('1,500,000');

    fireEvent.change(amountInput, { target: { value: '1000000001' } });
    expect(amountInput.value).toBe('1,000,000,001');
    fireEvent.change(screen.getByLabelText('항목명'), { target: { value: '초과 금액' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText('금액은 1원부터 10억 원까지 입력해 주세요')).toBeTruthy();
    expect(server.count('POST')).toBe(0);
  });

  it('marks zero-spend month bars as empty while keeping them selectable', async () => {
    stubServer({ get: ['current'] });
    await renderApp();

    const emptyBars = Array.from(document.querySelectorAll<HTMLButtonElement>('.bar.empty'));
    expect(emptyBars.length).toBeGreaterThan(0);

    const target = emptyBars[0];
    fireEvent.click(target);
    expect(target.getAttribute('aria-pressed')).toBe('true');
    expect(target.classList.contains('current')).toBe(true);
  });

  it('disables chip add, empty-state add, and first-use create buttons when locked', async () => {
    // 1) 초기 로드 실패(카테고리 없음) 시 첫 화면의 '카테고리 만들기' 잠금
    stubServer({ get: [failure()] });
    render(<App />);
    expect(await screen.findByText(/데이터를 불러오지 못했습니다/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '카테고리 만들기' }) as HTMLButtonElement).disabled).toBe(true);

    cleanup();
    vi.restoreAllMocks();

    // 2) 재조회 실패 시 칩 '+' 버튼과 장부 빈 상태의 '기록 추가' 버튼 모두 잠금
    stubServer({ get: ['current', failure()], mutation: () => ({ ...record, name: '수정됨' }) });
    await renderApp();

    // 기록이 없는 이전 달을 선택해 빈 상태 '기록 추가' 버튼을 노출합니다.
    const emptyBar = document.querySelector<HTMLButtonElement>('.bar.empty')!;
    fireEvent.click(emptyBar);
    expect(screen.getAllByRole('button', { name: '기록 추가' })).toHaveLength(2);

    // 이번 달로 돌아와 수정 → 재조회 실패 유도 후 다시 빈 달 선택
    fireEvent.click(screen.getByRole('button', { name: '메뉴' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '카테고리 관리' }));
    fireEvent.click(screen.getByRole('button', { name: '게임 수정' }));
    fireEvent.change(screen.getByLabelText('이름'), { target: { value: '게임2' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText(staleText)).toBeTruthy();

    expect((screen.getByRole('button', { name: '카테고리 추가' }) as HTMLButtonElement).disabled).toBe(true);
    for (const btn of screen.getAllByRole('button', { name: '기록 추가' })) {
      expect((btn as HTMLButtonElement).disabled).toBe(true);
    }
  });
});

describe('App all-categories view, search, calendar navigation, and save feedback', () => {
  const cat2 = { id: 'c2', name: '취미', icon: 'ti-palette' };

  it('defaults to all-categories view for multiple categories, shows month sum, and orders same-day newest first', async () => {
    const values = stubStorage();
    values.set(STORAGE_KEY, JSON.stringify({
      version: 1,
      categories: [category, cat2],
      records: [
        { id: 'r1', category: 'c1', name: '오전 구매', amount: 10000, date: today },
        { id: 'r2', category: 'c2', name: '오후 구매', amount: 25000, date: today },
      ],
    }));
    render(<App />);

    expect(await screen.findByRole('heading', { name: '지금까지 쓴 돈' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /전체/ }).getAttribute('aria-current')).toBe('page');
    // 카테고리별 비중 헤더에 월 총합 표시
    const shareSection = screen.getByLabelText('카테고리별 비중');
    expect(within(shareSection).getByText('35,000원')).toBeTruthy();

    // 같은 날짜에서는 나중에 추가된 기록이 먼저 표시되고, 전체 보기에서는 카테고리명이 함께 표시됩니다.
    const items = Array.from(document.querySelectorAll('.tx-item'));
    expect(items.map(el => el.getAttribute('aria-label'))).toEqual(['오후 구매 수정', '오전 구매 수정']);
    expect(items[0].textContent).toContain('취미');
    expect(items[1].textContent).toContain('게임');

    // 전체 보기에서 기록 추가를 열면 첫 번째 카테고리가 기본 선택됩니다.
    fireEvent.click(screen.getAllByRole('button', { name: '기록 추가' })[0]);
    expect((within(screen.getByRole('dialog')).getByLabelText('카테고리') as HTMLSelectElement).value).toBe('c1');
  });

  it('shows year consistently across calendar, share, and ledger, and returns via 이번 달 button', async () => {
    const prevYear = Number(today.slice(0, 4)) - 1;
    const prevYearDate = `${prevYear}-12-15`;
    const values = stubStorage();
    values.set(STORAGE_KEY, JSON.stringify({
      version: 1,
      categories: [category],
      records: [
        record,
        { id: 'r-old', category: 'c1', name: '작년 게임', amount: 40000, date: prevYearDate },
      ],
    }));
    render(<App />);
    await screen.findByRole('button', { name: '스팀 수정' });

    // 이번 달에는 '이번 달' 복귀 버튼이 없고, 지출이 있으므로 범례가 표시됩니다.
    expect(screen.queryByRole('button', { name: '이번 달' })).toBeNull();
    expect(document.querySelector('.cal-legend')).toBeTruthy();

    // 작년 12월까지 이동 (최대 12회 이전 달 클릭)
    const targetMonth = `${prevYear}-12`;
    let guard = 0;
    while (!document.querySelector('.cal-title')?.textContent?.includes(`${prevYear}년 12월`) && guard < 15) {
      fireEvent.click(screen.getByRole('button', { name: '이전 달' }));
      guard++;
    }
    expect(targetMonth).toBe(`${prevYear}-12`);
    expect(document.querySelector('.cal-title')?.textContent).toBe(`${prevYear}년 12월`);
    expect(screen.getByText(`${prevYear}년 12월 카테고리별 비중`)).toBeTruthy();
    expect(document.querySelector('.ledger-label')?.textContent).toContain(`${prevYear}년 12월 전체`);

    // '이번 달' 버튼으로 즉시 복귀
    fireEvent.click(screen.getByRole('button', { name: '이번 달' }));
    expect(screen.queryByRole('button', { name: '이번 달' })).toBeNull();
    expect(await screen.findByRole('button', { name: '스팀 수정' })).toBeTruthy();
  });

  it('syncs month/category view and shows toast feedback after saving a record', async () => {
    const values = stubStorage();
    values.set(STORAGE_KEY, JSON.stringify({
      version: 1,
      categories: [category, cat2],
      records: [record],
    }));
    render(<App />);
    await screen.findByRole('button', { name: '스팀 수정' });

    // 게임 카테고리로 전환한 뒤 이전 달로 이동해 오늘 날짜 기록 추가 → 이번 달로 자동 이동 + 토스트
    fireEvent.click(screen.getByRole('button', { name: /^게임 / }));
    fireEvent.click(screen.getByRole('button', { name: '이전 달' }));
    expect(screen.getByRole('button', { name: '이번 달' })).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: '기록 추가' })[0]);
    fireEvent.change(screen.getByLabelText('금액 (원)'), { target: { value: '15000' } });
    fireEvent.change(screen.getByLabelText('항목명'), { target: { value: '신작 DLC' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('기록을 추가했어요');
    expect(screen.queryByRole('button', { name: '이번 달' })).toBeNull();
    expect(await screen.findByRole('button', { name: '신작 DLC 수정' })).toBeTruthy();

    // 기록을 취미 카테고리로 이동 → 해당 카테고리로 전환 + 이동 안내 토스트
    fireEvent.click(screen.getByRole('button', { name: '신작 DLC 수정' }));
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('카테고리'), { target: { value: 'c2' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('‘취미’ 카테고리로 이동했어요'));
    expect(screen.getByRole('heading', { name: '지금까지 취미에 쓴 돈' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '신작 DLC 수정' })).toBeTruthy();
  });

  it('searches across all months and shows backup restore CTA on first-use screen', async () => {
    const values = stubStorage();
    // 1) 초기 빈 화면에 '백업 불러오기' 버튼 노출 확인
    render(<App />);
    await waitFor(() => expect(document.querySelector('.first-use')).toBeTruthy());
    expect(screen.getByRole('button', { name: '카테고리 만들기' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '백업 불러오기' })).toBeTruthy();

    cleanup();

    // 2) 이전 달 기록 포함 검색 동작 확인
    const prevYear = Number(today.slice(0, 4)) - 1;
    values.set(STORAGE_KEY, JSON.stringify({
      version: 1,
      categories: [category],
      records: [
        record,
        { id: 'r-old', category: 'c1', name: '젤다의 전설', amount: 64800, date: `${prevYear}-05-10` },
      ],
    }));
    render(<App />);
    await screen.findByRole('button', { name: '스팀 수정' });

    const searchInput = screen.getByLabelText('항목명 검색');
    fireEvent.change(searchInput, { target: { value: '젤다' } });
    expect(document.querySelector('.ledger-label')?.textContent).toContain('‘젤다’ 검색 결과');
    expect(screen.getByRole('button', { name: '젤다의 전설 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '스팀 수정' })).toBeNull();

    // 없는 검색어 → 빈 상태 & 검색 초기화 버튼
    fireEvent.change(searchInput, { target: { value: '없는항목' } });
    expect(screen.getByText('‘없는항목’에 맞는 기록이 없어요.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '검색 초기화' }));
    expect(screen.getByRole('button', { name: '스팀 수정' })).toBeTruthy();
  });
});

describe('Endfield presets and quick shop entry', () => {
  it('initializes the 4 Endfield categories in one click and applies shop presets in the record modal', async () => {
    const values = stubStorage();
    render(<App />);
    await waitFor(() => expect(document.querySelector('.first-use')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '엔드필드 기본 세트로 시작' }));
    expect(await screen.findByRole('heading', { name: '지금까지 쓴 돈' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('엔드필드 기본 카테고리를 준비했어요');

    const saved = JSON.parse(values.get(STORAGE_KEY)!);
    expect(saved.categories.map((c: { name: string }) => c.name)).toEqual(['월정액', '프로토콜 통행증', '패키지', '오리지늄 충전']);

    // 기록 추가 모달에서 '오리지늄 1트럭' 빠른 선택 시 금액·항목명·카테고리 자동 입력
    fireEvent.click(screen.getAllByRole('button', { name: '기록 추가' })[0]);
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /오리지늄 1트럭/ }));

    expect((within(dialog).getByLabelText('금액 (원)') as HTMLInputElement).value).toBe('93,000');
    expect((within(dialog).getByLabelText('항목명') as HTMLInputElement).value).toBe('오리지늄 1트럭');
    const select = within(dialog).getByLabelText('카테고리') as HTMLSelectElement;
    expect(select.selectedOptions[0].textContent).toBe('오리지늄 충전');

    // 저장 후 장부에 기록 반영
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('button', { name: '오리지늄 1트럭 수정' })).toBeTruthy();

    // 카테고리 관리에서 한국어 아이콘 aria-label 제공 확인
    fireEvent.click(screen.getByRole('button', { name: '카테고리 추가' }));
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: '오리지늄·보석' })).toBeTruthy();
  });
});

describe('App theme without storage', () => {
  it('renders with the default theme and still toggles', async () => {
    const blocked = () => { throw new DOMException('storage blocked', 'SecurityError'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    stubServer({ get: ['current'] });
    await renderApp();

    expect(document.body.dataset.theme).toBe('light');
    fireEvent.click(screen.getByRole('button', { name: '다크 모드로 전환' }));
    expect(document.body.dataset.theme).toBe('dark');
    expect(screen.getByRole('button', { name: '라이트 모드로 전환' })).toBeTruthy();
  });
});

describe('App with browser storage', () => {
  const stored = (values: Map<string, string>) => JSON.parse(values.get(STORAGE_KEY) ?? 'null');

  it('shows the ledger right away from storage without any server request or logout menu', async () => {
    const values = stubStorage();
    values.set(STORAGE_KEY, JSON.stringify({ version: 1, ...initial }));
    await renderApp();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '메뉴' }));
    expect(screen.getByRole('menuitem', { name: /데이터 백업/ })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /로그아웃/ })).toBeNull();
  });

  it('keeps created categories and records after remounting', async () => {
    const values = stubStorage();
    render(<App />);
    await waitFor(() => expect(document.querySelector('.first-use')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '메뉴' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '카테고리 관리' }));
    fireEvent.change(screen.getByLabelText('이름'), { target: { value: '여행' } });
    fireEvent.click(screen.getByRole('button', { name: '추가' }));
    await waitFor(() => expect(stored(values)?.categories).toHaveLength(1));
    // 카테고리를 추가하면 창이 닫히고 그 카테고리가 선택됩니다.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getAllByRole('button', { name: '기록 추가' })[0]);
    fireEvent.change(screen.getByLabelText('금액 (원)'), { target: { value: '300000' } });
    fireEvent.change(screen.getByLabelText('항목명'), { target: { value: '항공권' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(stored(values)?.records).toHaveLength(1));

    cleanup();
    render(<App />);
    expect(await screen.findByRole('button', { name: '항공권 수정' })).toBeTruthy();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('locks changes and backup when stored data is corrupted, keeping the stored value', async () => {
    const values = stubStorage();
    values.set(STORAGE_KEY, '{not json');
    render(<App />);
    expect(await screen.findByText(/저장된 데이터가 손상되었거나/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '메뉴' }));
    expect((screen.getByRole('menuitem', { name: /데이터 백업/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('menuitem', { name: /데이터 복원/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('menuitem', { name: '카테고리 관리' }));
    expect((screen.getByRole('button', { name: '추가' }) as HTMLButtonElement).disabled).toBe(true);
    expect(values.get(STORAGE_KEY)).toBe('{not json');
  });
});
