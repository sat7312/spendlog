import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { api, ApiError, seoulToday, STORAGE_KEY, type EndfieldData, type SpendEntry } from './api';

const today = seoulToday();
const sampleEntry: SpendEntry = { id: 'e1', type: 'pack', name: '헤드헌팅 조합', amount: 20000, date: today, note: '레바테인 픽업' };
const initial: EndfieldData = { monthlyCap: null, entries: [sampleEntry] };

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

describe('Endfield Billing Terminal core workflows', () => {
  it('logs monthly pass and protocol pass in one click and updates truck readout', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByRole('heading', { name: '엔드필드 누적 과금' })).toBeTruthy());

    const routineButtons = screen.getAllByRole('button', { name: '바로 기록' });
    expect(routineButtons).toHaveLength(2);

    fireEvent.click(routineButtons[0]);
    expect(await screen.findByText('월정액 5,900원을 기록했어요')).toBeTruthy();
    expect(screen.getByRole('button', { name: '월정액 수정' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '바로 기록' }));
    expect(await screen.findByText('프로토콜 통행증 12,000원을 기록했어요')).toBeTruthy();
    expect(screen.getByRole('button', { name: '프로토콜 통행증 수정' })).toBeTruthy();
    expect(screen.getAllByText('결제 완료')).toHaveLength(2);
    expect(screen.getByText('≈ 0.2 트럭')).toBeTruthy();
  });

  it('opens quick store item prefilled, saves with pickup note, and filters by type and note', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByRole('button', { name: /오리지늄 1트럭/ })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /오리지늄 1트럭/ }));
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

    // 월정액 추가 후 유형 필터 및 메모 검색 검증
    fireEvent.click(screen.getAllByRole('button', { name: '바로 기록' })[0]);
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

  it('sets monthly cap, shows over-cap alert when exceeded, and clears cap', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByRole('button', { name: '한도 설정' })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '한도 설정' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '5만' }));
    expect((within(dialog).getByLabelText('월 한도 (원)') as HTMLInputElement).value).toBe('50,000');
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));

    expect(await screen.findByText('월 한도를 50,000원으로 설정했어요')).toBeTruthy();

    // 1트럭(93,000원) 기록 시 한도 초과 배지 표시
    fireEvent.click(screen.getByRole('button', { name: /오리지늄 1트럭/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '저장' }));
    expect(await screen.findByText('초과')).toBeTruthy();

    // 한도 해제
    fireEvent.click(screen.getByRole('button', { name: '변경' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '한도 해제' }));
    expect(await screen.findByText('월 과금 한도를 해제했어요')).toBeTruthy();
    expect(screen.queryByText('초과')).toBeNull();
  });

  it('exposes only Endfield backup/restore in the menu without any legacy import UI', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByRole('heading', { name: '엔드필드 누적 과금' })).toBeTruthy());

    expect(screen.queryByRole('button', { name: /기존 백업/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '메뉴' }));
    expect(screen.getByRole('menuitem', { name: /데이터 백업/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /데이터 복원/ })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: /기존 백업/ })).toBeNull();
  });

  it('views records by month with stepper, all-period month grouping, and cross-month search', async () => {
    const year = Number(today.slice(0, 4));
    const mon = Number(today.slice(5, 7));
    const prevDate = new Date(Date.UTC(year, mon - 2, 10)).toISOString().slice(0, 10);
    const prevYear = Number(prevDate.slice(0, 4));
    const prevMon = Number(prevDate.slice(5, 7));

    const values = stubStorage();
    values.set(STORAGE_KEY, JSON.stringify({
      version: 1,
      monthlyCap: null,
      entries: [
        { id: 'e-now', type: 'monthly', name: '이번 달 월정액', amount: 5900, date: today },
        { id: 'e-prev', type: 'originium', name: '지난달 트럭', amount: 93000, date: prevDate, note: '지난 픽업' },
      ],
    }));

    render(<App />);
    // 기본은 이번 달 보기 → 이번 달 기록만 표시
    expect(await screen.findByRole('button', { name: '이번 달 월정액 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '지난달 트럭 수정' })).toBeNull();
    expect((screen.getByRole('button', { name: '다음 달' }) as HTMLButtonElement).disabled).toBe(true);

    // 이전 달 버튼 클릭 → 지난달 기록만 표시
    fireEvent.click(screen.getByRole('button', { name: '이전 달' }));
    expect(screen.getByRole('button', { name: '지난달 트럭 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이번 달 월정액 수정' })).toBeNull();
    expect(screen.getByRole('button', { name: '이번 달' })).toBeTruthy();

    // 전체 기간 토글 → 월별 그룹 헤더와 양쪽 달 기록 모두 표시
    fireEvent.click(screen.getByRole('button', { name: '전체 기간' }));
    expect(screen.getByRole('button', { name: '이번 달 월정액 수정' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '지난달 트럭 수정' })).toBeTruthy();
    const logPanel = screen.getByLabelText('결제 로그');
    const prevGroupBtn = within(logPanel).getByRole('button', { name: new RegExp(`${prevYear}년 ${prevMon}월`) });
    fireEvent.click(prevGroupBtn);
    expect(screen.getByRole('button', { name: '지난달 트럭 수정' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이번 달 월정액 수정' })).toBeNull();

    // 이번 달로 복귀한 상태에서 지난달 항목 검색 → 전체 기간에서 검색됨
    fireEvent.click(screen.getByRole('button', { name: '이번 달' }));
    expect(screen.queryByRole('button', { name: '지난달 트럭 수정' })).toBeNull();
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
