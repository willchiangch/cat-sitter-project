import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ClampedText from './ClampedText';
import { isClampOverflowing } from './clampedTextLogic';

/**
 * SD-FRONTEND-SPEC §2.10 / SD-SUPPLY §9.4：jsdom 沒有版面計算（scrollHeight / clientHeight 恆為 0），
 * 以 stub 兩值驗「溢出 → 顯示切換、未溢出 → 不顯示」、aria-expanded 與兩段文案；實際行數由 E2E（TS-018 PM-08 / PM-09）驗。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const stubHeights = (scrollHeight: number, clientHeight: number) => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(scrollHeight);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(clientHeight);
};

const render = (text = '第一行\n第二行\n第三行\n第四行\n第五行\n第六行') =>
  act(() => {
    root.render(<ClampedText text={text} testid="public-booking-sitter-bio" />);
  });

const toggle = () =>
  container.querySelector<HTMLButtonElement>('[data-testid="public-booking-sitter-bio-toggle"]');

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('isClampOverflowing', () => {
  it('scrollHeight 超過 clientHeight + 1 才算溢出（容許 1px 誤差、恰好 N 行不算）', () => {
    expect(isClampOverflowing(121, 120)).toBe(false);
    expect(isClampOverflowing(120, 120)).toBe(false);
    expect(isClampOverflowing(122, 120)).toBe(true);
    expect(isClampOverflowing(0, 0)).toBe(false);
  });
});

describe('ClampedText', () => {
  it('溢出 → 顯示切換鈕「顯示更多」、aria-expanded=false；點擊後「隱藏內容」、aria-expanded=true；再點回收合', () => {
    stubHeights(144, 120);
    render();
    const bio = container.querySelector<HTMLElement>('[data-testid="public-booking-sitter-bio"]');
    expect(bio?.textContent).toBe('第一行\n第二行\n第三行\n第四行\n第五行\n第六行');
    expect(bio?.style.whiteSpace).toBe('pre-wrap');
    expect(bio?.style.overflowWrap).toBe('anywhere');
    expect(bio?.style.overflow).toBe('hidden');
    expect(toggle()?.textContent).toBe('顯示更多');
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false');

    act(() => toggle()!.click());
    expect(toggle()?.textContent).toBe('隱藏內容');
    expect(toggle()?.getAttribute('aria-expanded')).toBe('true');
    expect(bio?.style.overflow).toBe('');

    act(() => toggle()!.click());
    expect(toggle()?.textContent).toBe('顯示更多');
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
  });

  it('未溢出（scrollHeight ≤ clientHeight + 1）→ 不顯示切換鈕', () => {
    stubHeights(121, 120);
    render('第一行\n第二行\n第三行\n第四行\n第五行');
    expect(toggle()).toBeNull();
  });

  it('文字以文字節點輸出，不解析 HTML', () => {
    stubHeights(0, 0);
    render('<img src=x onerror=alert(1)>');
    const bio = container.querySelector('[data-testid="public-booking-sitter-bio"]');
    expect(bio?.querySelector('img')).toBeNull();
    expect(bio?.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('ResizeObserver 回呼時重新量測（寬度變窄後溢出 → 出現切換鈕）', () => {
    let cb: ResizeObserverCallback = () => {};
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(c: ResizeObserverCallback) {
          cb = c;
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      }
    );
    stubHeights(120, 120);
    render();
    expect(toggle()).toBeNull();
    stubHeights(150, 120);
    act(() => cb([], {} as ResizeObserver));
    expect(toggle()?.textContent).toBe('顯示更多');
  });
});
