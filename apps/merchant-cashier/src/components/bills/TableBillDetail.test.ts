import { mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '@/i18n';
import type { DineInCanonicalState, TableCardView, TableSessionDetail } from '@/types';
import TableBillDetail from './TableBillDetail.vue';

const table: TableCardView = {
  id: 'table-1', merchantId: 'merchant-1', tableNo: 'A01', qrToken: 'test-token', qrVersion: 1,
  status: 'ACTIVE', operationalStatus: 'IN_USE', canCloseSession: false, currentSession: null,
};

const session: TableSessionDetail = {
  id: 'session-1', sessionNo: 'TS-1', merchantId: 'merchant-1', tableId: 'table-1', tableNo: 'A01',
  status: 'OPEN', openedAt: '2026-08-30T00:00:00.000Z', orderCount: 1, itemCount: 2,
  totalAmountVnd: '120000', originalAmountVnd: '120000', payableAmountVnd: '120000',
  pendingOrderCount: 0, unfinishedOrderCount: 1, orders: [],
};

describe('TableBillDetail canonical-state UI', () => {
  afterEach(() => setLocale('zh'));
  it('shows partial quantities and a struck-through full return without action buttons', async () => {
    const state = canonical();
    state.items[0]!.returnedQuantity = 1;
    state.returnedItems = [{ ...state.items[0]!, lineKey: 'returned:71', quantity: 0, returnedQuantity: 3, subtotalVnd: '0' }];
    const wrapper = mountDetail({ canonicalState: state });
    expect(wrapper.text()).toContain('原点 3 · 已退 1 · 有效 2');
    const returned = wrapper.get('.dish-fully-returned');
    expect(returned.text()).toContain('已退菜 × 3');
    expect(returned.find('button').exists()).toBe(false);
    await setLocale('vi');
    expect(returned.text()).toContain('Đã hủy × 3');
    expect(wrapper.text()).toContain('Đã gọi 3 · Đã hủy 1 · Còn lại 2');
  });

  it('renders only dish, quantity and price without raw order state labels', () => {
    const wrapper = mountDetail();
    expect(wrapper.get('[data-testid="table-item-summary"]').text()).toContain('牛肉粉');
    expect(wrapper.get('.committed-item-stepper output').text()).toBe('2');
    expect(wrapper.get('.table-item-summary-row__item-price').text()).toContain('120,000');
    expect(wrapper.find('.table-item-summary-row__source').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('待提交');
    expect(wrapper.text()).not.toContain('本次待加');
    expect(wrapper.text()).not.toContain('正在处理');
    expect(wrapper.text()).not.toContain('结果尚未确认');
  });

  it('emits immediate canonical line increase and decrease intents', async () => {
    const wrapper = mountDetail();
    await wrapper.get('[data-testid="increase-canonical-line"]').trigger('click');
    await wrapper.get('[data-testid="decrease-canonical-line"]').trigger('click');
    expect(wrapper.emitted('increaseLine')?.[0]?.[0]).toMatchObject({ lineKey: canonical().items[0]!.lineKey, quantity: 2 });
    expect(wrapper.emitted('decreaseLine')?.[0]?.[0]).toMatchObject({ lineKey: canonical().items[0]!.lineKey, quantity: 2 });
  });

  it('does not expose a manual empty-release action in the V2.1 bill dock', async () => {
    const wrapper = mountDetail({ canonicalState: canonical(1), checkoutDisabled: true });
    await wrapper.setProps({ canonicalState: canonical(0) });
    expect(wrapper.get('[data-testid="right-panel-header"]').text()).toContain('A01');
    expect(wrapper.get('[data-testid="right-panel-header"]').text()).toContain('用餐中');
    expect(wrapper.find('[data-testid="right-panel-empty-table"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="dinein-release-empty"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="dinein-checkout"]').attributes('disabled')).toBeDefined();
  });

  it('disables decrement below locked quantity and disables historical product increment', () => {
    const state = canonical(1);
    state.items[0]!.lockedQuantity = 1;
    state.items[0]!.adjustableQuantity = 0;
    state.items[0]!.productId = null;
    const wrapper = mountDetail({ canonicalState: state });
    expect(wrapper.get('[data-testid="decrease-canonical-line"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="increase-canonical-line"]').attributes('disabled')).toBeDefined();
  });

  it('keeps remarks distinct and user-visible without exposing raw ids', () => {
    const state = canonical(2);
    state.items.push({ ...state.items[0]!, lineKey: `dline:sha256:${'2'.repeat(64)}`, remark: '少辣', quantity: 1, subtotalVnd: '60000' });
    const wrapper = mountDetail({ canonicalState: state });
    expect(wrapper.findAll('.table-item-summary-row')).toHaveLength(2);
    expect(wrapper.text()).toContain('少辣');
    expect(wrapper.text()).not.toContain(state.revision);
    expect(wrapper.text()).not.toContain('order-');
  });

  it('uses canonical totals for original, discount, rounding and payable', () => {
    const state = canonical(2);
    state.totals = { originalAmountVnd: '120000', discountPayableRateBps: 9000, discountAmountVnd: '12000', roundingAmountVnd: '8000', payableAmountVnd: '100000' };
    const wrapper = mountDetail({ canonicalState: state });
    expect(wrapper.get('.dinein-settlement-summary').text()).toContain('120,000');
    expect(wrapper.get('.dinein-settlement-summary').text()).toContain('12,000');
    expect(wrapper.get('.dinein-settlement-summary').text()).toContain('8,000');
    expect(wrapper.get('.dinein-settlement-summary').text()).toContain('100,000');
  });

  it('updates localized dish names without changing the line identity', async () => {
    const wrapper = mountDetail();
    setLocale('vi');
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.table-item-summary-row__name strong').text()).toBe('Phở bò');
    setLocale('en');
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.table-item-summary-row__name strong').text()).toBe('Beef pho');
  });

  it('shows the compressed dish thumbnail and falls back to a placeholder if it fails', async () => {
    const state = canonical();
    state.items[0]!.menuThumbnailUrl = '/uploads/product-thumbnails/1/hash-menu.webp';
    const wrapper = mountDetail({ canonicalState: state });
    const image = wrapper.get('.canonical-table-item-row__thumbnail img');
    expect(image.attributes('src')).toContain('/uploads/product-thumbnails/1/hash-menu.webp');
    expect(image.attributes('loading')).toBe('lazy');
    expect(image.attributes('alt')).toBe('');

    await image.trigger('error');
    expect(wrapper.find('.canonical-table-item-row__thumbnail img').exists()).toBe(false);
    expect(wrapper.find('.canonical-table-item-row__thumbnail svg').exists()).toBe(true);
  });

  it('falls back to the Chinese product name when the selected language is missing', async () => {
    const state = canonical();
    state.items[0]!.productNameVi = '   ';
    state.items[0]!.productNameEn = null;
    const wrapper = mountDetail({ canonicalState: state });

    setLocale('vi');
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.canonical-table-item-row__title').text()).toBe('牛肉粉');
    setLocale('en');
    await wrapper.vm.$nextTick();
    expect(wrapper.get('.canonical-table-item-row__title').text()).toBe('牛肉粉');
  });

  it('keeps three-digit quantities and long amounts complete', () => {
    const state = canonical(123);
    state.items[0]!.subtotalVnd = '14000000';
    state.totals.originalAmountVnd = '14000000';
    state.totals.payableAmountVnd = '14000000';
    const wrapper = mountDetail({ canonicalState: state });
    expect(wrapper.get('.committed-item-stepper').classes()).toContain('committed-item-stepper--wide-quantity');
    expect(wrapper.get('.committed-item-stepper output').text()).toBe('123');
    expect(wrapper.get('.table-item-summary-row__item-price').text()).toContain('14,000,000');
  });

  it('uses the amount-row action as a stateful production notification', async () => {
    const wrapper = mountDetail();
    const button = wrapper.get('[data-testid="table-production-notify"]');
    expect(button.text()).toContain('通知');
    expect(button.attributes('disabled')).toBeUndefined();
    await button.trigger('click');
    expect(wrapper.emitted('notifyProduction')).toHaveLength(1);

    const state = canonical();
    state.productionNotification = {
      status: 'UP_TO_DATE',
      pendingItemQuantity: 0,
      pendingOrderCount: 0,
      configuredDestinationCount: 2,
    };
    await wrapper.setProps({ canonicalState: state });
    expect(wrapper.get('[data-testid="table-production-notify"]').attributes('disabled')).toBeDefined();
  });

  it('uses the isolated mobile V2 bill navigation and direct action dock', async () => {
    const wrapper = mountDetail({ mobileV2Presentation: true });

    await wrapper.get('[data-testid="mobile-v2-bill-back"]').trigger('click');
    await wrapper.get('[data-testid="mobile-v2-bill-add-items"]').trigger('click');
    expect(wrapper.emitted('back')).toHaveLength(1);
    expect(wrapper.emitted('addItems')).toHaveLength(1);

    await wrapper.get('[data-testid="mobile-v2-bill-more"]').trigger('click');
    expect(wrapper.get('[data-testid="mobile-v2-bill-transfer"]').text()).toContain('整桌转台');
    await wrapper.get('[data-testid="mobile-v2-bill-transfer"]').trigger('click');
    expect(wrapper.emitted('transfer')).toHaveLength(1);

    const dock = wrapper.get('[data-testid="mobile-v2-bill-action-dock"]');
    expect(dock.find('[data-testid="print-primary"]').exists()).toBe(true);
    expect(dock.find('[data-testid="mobile-v2-bill-adjustment"]').exists()).toBe(true);
    expect(dock.find('[data-testid="dinein-checkout"]').exists()).toBe(true);
    expect(dock.text()).not.toContain('更多');
  });
});

function mountDetail(extraProps: Record<string, unknown> = {}) {
  return mount(TableBillDetail, {
    props: { table, session, canonicalState: canonical(), orderableProductIds: new Set(['product-1']), ...extraProps },
    global: {
      plugins: [createPinia()],
      stubs: {
        PrintJobActions: { props: ['disabled'], template: '<button data-testid="print-primary" :disabled="disabled">Print</button>' },
      },
    },
  });
}

function canonical(quantity = 2): DineInCanonicalState {
  return {
    sessionId: 'session-1', tableId: 'table-1', tableNo: 'A01', tableName: null, openedAt: '2026-08-30T00:00:00.000Z', sessionStatus: 'OPEN',
    revision: `dcs2:sha256:${'1'.repeat(64)}`,
    items: quantity ? [{
      lineKey: `dline:sha256:${'1'.repeat(64)}`, productId: 'product-1', productNameZh: '牛肉粉', productNameVi: 'Phở bò', productNameEn: 'Beef pho',
      remark: '', optionSignature: '', activeSince: '2026-08-30T00:00:01.000Z', displayOrderKey: '2026-08-30T00:00:01.000Z:1:line', unitPriceVnd: '60000', quantity, lockedQuantity: 0, adjustableQuantity: quantity,
      subtotalVnd: (BigInt(quantity) * 60_000n).toString(), adjustability: 'RETURN', sourceSummary: { staffQuantity: quantity, qrQuantity: 0 },
    }] : [],
    totals: { originalAmountVnd: (BigInt(quantity) * 60_000n).toString(), discountPayableRateBps: null, discountAmountVnd: '0', roundingAmountVnd: '0', payableAmountVnd: (BigInt(quantity) * 60_000n).toString() },
    productionNotification: { status: 'READY', pendingItemQuantity: quantity, pendingOrderCount: quantity ? 1 : 0, configuredDestinationCount: 2 },
    blockers: [], generatedAt: '2026-08-30T00:00:00.000Z',
  };
}
