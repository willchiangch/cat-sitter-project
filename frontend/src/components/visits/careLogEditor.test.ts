import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import CareLogEditor from './CareLogEditor';
import type { CareLogView, VisitDetail } from '../../api/fulfillApi';
import { visitKeys } from '../../hooks/useVisits';

vi.mock('../../api/fulfillApi', () => ({
  getCareLog: vi.fn(() => new Promise(() => {})),
  getVisit: vi.fn(),
  getOwnerToday: vi.fn(),
  getSitterDashboard: vi.fn(),
  deleteCareLogMedia: vi.fn(),
  saveCareLogDraft: vi.fn(),
  submitCareLog: vi.fn()
}));

const visit = {
  visitId: 'v1',
  orderId: 'o1',
  name: '早上服務',
  serviceDate: '2026-12-05',
  status: 'IN_PROGRESS',
  orderStatus: 'IN_PROGRESS',
  allowedActions: ['EDIT_CARE_LOG'],
  dateReached: true,
  zombieDeadlinePassed: false
} as unknown as VisitDetail;

const log = (o: Partial<CareLogView> = {}): CareLogView => ({
  visitId: 'v1',
  visitName: '早上服務',
  serviceDate: '2026-12-05',
  editable: true,
  submittable: false,
  quota: { planTier: 'BASIC', imageLimit: 5, imageUsed: 0, videoLimit: 0, videoUsed: 0 },
  media: [],
  ...o
});

const typeInto = (el: HTMLTextAreaElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};

let root: Root | null = null;
let container: HTMLDivElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

describe('CareLogEditor（PRD-022 BR-8）', () => {
  it('第一次上傳建立日誌（careLogId 由無變有）後，未暫存的文字仍保留', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = visitKeys.careLog('o1', 'v1');
    qc.setQueryData(key, log());
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(CareLogEditor, { visit, onChanged: () => {} })
        )
      );
    });
    const textarea = () =>
      container!.querySelector<HTMLTextAreaElement>('[data-testid="sitter-care-log-input-text"]')!;
    await act(async () => typeInto(textarea(), '未存'));
    expect(textarea().value).toBe('未存');

    // 上傳完成 → F13 重抓回來的日誌已有 careLogId 與媒體
    await act(async () => {
      qc.setQueryData(
        key,
        log({
          careLogId: 'cl-1',
          status: 'DRAFT',
          quota: { planTier: 'BASIC', imageLimit: 5, imageUsed: 1, videoLimit: 0, videoUsed: 0 }
        })
      );
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(container!.querySelector('[data-testid="sitter-care-log-status"]')?.textContent).toBe(
      '草稿'
    );
    expect(textarea().value).toBe('未存');
  });
});
