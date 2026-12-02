import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { OrderStatus, OrderType, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { calculateSettlementAdjustment } from '../orders/settlement-adjustment';

export const DINE_IN_CANONICAL_BILLABLE_STATUSES = new Set<OrderStatus>([
  'PENDING_ACCEPTANCE',
  'ACCEPTED',
  'PREPARING',
  'READY',
  'DELIVERING',
  'COMPLETED',
]);

export type DineInCanonicalAdjustability = 'DECREASE' | 'RETURN' | 'LOCKED';

export type DineInCanonicalSessionRow = {
  id: bigint;
  merchantId: bigint;
  tableId: bigint;
  status: string;
  openTableId: bigint | null;
  tableNo: string;
  tableName: string | null;
  openedAt: Date;
  discountPayableRateBps: number | null;
  discountAmountVnd: bigint;
  discountAppliedByStaffId: bigint | null;
  roundingAmountVnd: bigint;
  roundingAppliedByStaffId: bigint | null;
};

export type DineInCanonicalOrderRow = {
  id: bigint;
  status: OrderStatus;
  orderType: OrderType;
  userId: bigint | null;
  createdByStaffId: bigint | null;
  itemAmountVnd: bigint;
  deliveryFeeVnd: bigint;
  totalAmountVnd: bigint;
  createdAt: Date;
};

export type DineInCanonicalItemRow = {
  id: bigint;
  orderId: bigint;
  productId: bigint | null;
  menuThumbnailUrl?: string | null;
  productNameZhSnapshot: string;
  productNameZh: string | null;
  productNameVi: string | null;
  productNameEn: string | null;
  remark: string | null;
  unitPriceVnd: bigint;
  quantity: number;
  productionNotifiedQuantity: number;
  returnedQuantity?: number;
  subtotalVnd: bigint;
  createdAt: Date;
};

export type DineInCanonicalStatusLogRow = {
  id: bigint;
  orderId: bigint;
  action: string | null;
  metadata: Prisma.JsonValue | null;
  createdAt: Date;
};

export type DineInCanonicalSource = {
  session: DineInCanonicalSessionRow;
  orders: DineInCanonicalOrderRow[];
  items: DineInCanonicalItemRow[];
  statusLogs: DineInCanonicalStatusLogRow[];
};

export type DineInCanonicalLineInternal = {
  lineKey: string;
  productId: string | null;
  menuThumbnailUrl: string | null;
  productNameZh: string;
  productNameVi: string | null;
  productNameEn: string | null;
  remark: string;
  optionSignature: string;
  activeSince: string;
  displayOrderKey: string;
  unitPriceVnd: string;
  quantity: number;
  returnedQuantity?: number;
  lockedQuantity: number;
  unnotifiedQuantity: number;
  adjustableQuantity: number;
  subtotalVnd: string;
  adjustability: DineInCanonicalAdjustability;
  sourceSummary: {
    staffQuantity: number;
    qrQuantity: number;
  };
  rawItems: Array<{
    itemId: bigint;
    orderId: bigint;
    orderStatus: OrderStatus;
    quantity: number;
    productionNotifiedQuantity: number;
    returnedQuantity?: number;
    unitPriceVnd: bigint;
    createdAt: Date;
  }>;
};

export type DineInCanonicalStateInternal = {
  orders: DineInCanonicalOrderRow[];
  sessionId: string;
  tableId: string;
  tableNo: string;
  tableName: string | null;
  openedAt: string;
  sessionStatus: string;
  revision: string;
  items: DineInCanonicalLineInternal[];
  returnedItems?: DineInCanonicalLineInternal[];
  totals: {
    originalAmountVnd: string;
    discountPayableRateBps: number | null;
    discountAmountVnd: string;
    roundingAmountVnd: string;
    payableAmountVnd: string;
  };
  blockers: string[];
  generatedAt: string;
};

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class DineInCanonicalStateService {
  constructor(private readonly prisma: PrismaService) {}

  getState(merchantId: bigint, sessionId: bigint) {
    return this.prisma.$transaction(
      async (tx) => this.buildWithClient(tx, merchantId, sessionId),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async buildWithClient(
    client: DbClient,
    merchantId: bigint,
    sessionId: bigint,
  ) {
    const session = await client.tableSession.findFirst({
      where: { id: sessionId, merchantId, voidedAt: null },
      select: {
        id: true,
        merchantId: true,
        tableId: true,
        status: true,
        openTableId: true,
        openedAt: true,
        discountPayableRateBps: true,
        discountAmountVnd: true,
        discountAppliedByStaffId: true,
        roundingAmountVnd: true,
        roundingAppliedByStaffId: true,
        table: { select: { tableNo: true, tableName: true } },
        orders: {
          select: {
            id: true,
            status: true,
            orderType: true,
            userId: true,
            createdByStaffId: true,
            itemAmountVnd: true,
            deliveryFeeVnd: true,
            totalAmountVnd: true,
            createdAt: true,
            statusLogs: {
              select: {
                id: true,
                orderId: true,
                action: true,
                metadata: true,
                createdAt: true,
              },
              orderBy: { id: 'asc' },
            },
            items: {
              select: {
                id: true,
                orderId: true,
                productId: true,
                productNameZhSnapshot: true,
                product: {
                  select: { nameZh: true, nameVi: true, nameEn: true, menuThumbnailUrl: true },
                },
                remark: true,
                unitPriceVnd: true,
                quantity: true,
                productionNotifiedQuantity: true,
                returnedQuantity: true,
                subtotalVnd: true,
                createdAt: true,
              },
              orderBy: { id: 'asc' },
            },
          },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!session) {
      throw new NotFoundException({
        code: 'TABLE_SESSION_NOT_FOUND',
        message: '桌台会话不存在',
      });
    }
    const source: DineInCanonicalSource = {
      session: {
        id: session.id,
        merchantId: session.merchantId,
        tableId: session.tableId,
        status: session.status,
        openTableId: session.openTableId,
        tableNo: session.table.tableNo,
        tableName: session.table.tableName,
        openedAt: session.openedAt,
        discountPayableRateBps: session.discountPayableRateBps,
        discountAmountVnd: session.discountAmountVnd,
        discountAppliedByStaffId: session.discountAppliedByStaffId,
        roundingAmountVnd: session.roundingAmountVnd,
        roundingAppliedByStaffId: session.roundingAppliedByStaffId,
      },
      orders: session.orders.map(({ items: _items, statusLogs: _statusLogs, ...order }) => order),
      items: session.orders.flatMap((order) => order.items.map((item) => ({
        id: item.id,
        orderId: item.orderId,
        productId: item.productId,
        menuThumbnailUrl: item.product?.menuThumbnailUrl ?? null,
        productNameZhSnapshot: item.productNameZhSnapshot,
        productNameZh: item.product?.nameZh ?? null,
        productNameVi: item.product?.nameVi ?? null,
        productNameEn: item.product?.nameEn ?? null,
        remark: item.remark,
        unitPriceVnd: item.unitPriceVnd,
        quantity: item.quantity,
        productionNotifiedQuantity: item.productionNotifiedQuantity,
        returnedQuantity: item.returnedQuantity,
        subtotalVnd: item.subtotalVnd,
        createdAt: item.createdAt,
      }))),
      statusLogs: session.orders.flatMap((order) => order.statusLogs),
    };
    return this.toPublicState(this.build(source));
  }

  /**
   * Builds from current locking reads. Callers must lock the dining-table row
   * first so every DINE_IN writer follows table -> session -> orders -> items.
   */
  async buildLockedWithClient(
    tx: Prisma.TransactionClient,
    merchantId: bigint,
    sessionId: bigint,
  ) {
    const sessionRows = await tx.$queryRaw<Array<{
      id: bigint;
      merchant_id: bigint;
      table_id: bigint;
      status: string;
      open_table_id: bigint | null;
      table_no: string;
      table_name: string | null;
      opened_at: Date;
      discount_payable_rate_bps: number | null;
      discount_amount_vnd: bigint;
      discount_applied_by_staff_id: bigint | null;
      rounding_amount_vnd: bigint;
      rounding_applied_by_staff_id: bigint | null;
    }>>`
      SELECT ts.id, ts.merchant_id, ts.table_id, ts.status, ts.open_table_id,
             ts.opened_at,
             dt.table_no, dt.table_name,
             ts.discount_payable_rate_bps, ts.discount_amount_vnd,
             ts.discount_applied_by_staff_id, ts.rounding_amount_vnd,
             ts.rounding_applied_by_staff_id
      FROM table_sessions ts
      INNER JOIN dining_tables dt ON dt.id = ts.table_id
      WHERE ts.id = ${sessionId} AND ts.merchant_id = ${merchantId} AND ts.voided_at IS NULL
      FOR UPDATE
    `;
    const lockedSession = sessionRows[0];
    if (!lockedSession) {
      throw new NotFoundException({
        code: 'TABLE_SESSION_NOT_FOUND',
        message: '桌台会话不存在',
      });
    }
    const orderRows = await tx.$queryRaw<Array<{
      id: bigint;
      status: OrderStatus;
      order_type: OrderType;
      user_id: bigint | null;
      created_by_staff_id: bigint | null;
      item_amount_vnd: bigint;
      delivery_fee_vnd: bigint;
      total_amount_vnd: bigint;
      created_at: Date;
    }>>`
      SELECT id, status, order_type, user_id, created_by_staff_id,
             item_amount_vnd, delivery_fee_vnd, total_amount_vnd, created_at
      FROM orders
      WHERE table_session_id = ${sessionId} AND merchant_id = ${merchantId}
      ORDER BY id
      FOR UPDATE
    `;
    const itemRows = await tx.$queryRaw<Array<{
      id: bigint;
      order_id: bigint;
      product_id: bigint | null;
      product_name_zh_snapshot: string;
      remark: string | null;
      unit_price_vnd: bigint;
      quantity: number;
      production_notified_quantity: number;
      returned_quantity: number;
      subtotal_vnd: bigint;
      created_at: Date;
    }>>`
      SELECT oi.id, oi.order_id, oi.product_id,
             oi.product_name_zh_snapshot,
             oi.remark, oi.unit_price_vnd, oi.quantity, oi.production_notified_quantity, oi.returned_quantity, oi.subtotal_vnd,
             oi.created_at
      FROM order_items oi
      INNER JOIN orders o ON o.id = oi.order_id
      WHERE o.table_session_id = ${sessionId} AND o.merchant_id = ${merchantId}
      ORDER BY oi.order_id, oi.id
      FOR UPDATE
    `;
    const statusLogRows = await tx.orderStatusLog.findMany({
      where: {
        order: { tableSessionId: sessionId, merchantId },
      },
      select: {
        id: true,
        orderId: true,
        action: true,
        metadata: true,
        createdAt: true,
      },
      orderBy: { id: 'asc' },
    });
    // Product names are cosmetic. Read them only after the canonical write-lock
    // chain is complete so product maintenance can never invert the required
    // table -> session -> orders -> items lock order.
    const productIds = [...new Set(itemRows
      .map((item) => item.product_id)
      .filter((productId): productId is bigint => productId !== null))];
    const products = productIds.length
      ? await tx.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, nameZh: true, nameVi: true, nameEn: true, menuThumbnailUrl: true },
        })
      : [];
    const productsById = new Map(
      products.map((product) => [product.id.toString(), product]),
    );
    return this.build({
      session: {
        id: lockedSession.id,
        merchantId: lockedSession.merchant_id,
        tableId: lockedSession.table_id,
        status: lockedSession.status,
        openTableId: lockedSession.open_table_id,
        tableNo: lockedSession.table_no,
        tableName: lockedSession.table_name,
        openedAt: lockedSession.opened_at,
        discountPayableRateBps: lockedSession.discount_payable_rate_bps,
        discountAmountVnd: lockedSession.discount_amount_vnd,
        discountAppliedByStaffId: lockedSession.discount_applied_by_staff_id,
        roundingAmountVnd: lockedSession.rounding_amount_vnd,
        roundingAppliedByStaffId: lockedSession.rounding_applied_by_staff_id,
      },
      orders: orderRows.map((order) => ({
        id: order.id,
        status: order.status,
        orderType: order.order_type,
        userId: order.user_id,
        createdByStaffId: order.created_by_staff_id,
        itemAmountVnd: order.item_amount_vnd,
        deliveryFeeVnd: order.delivery_fee_vnd,
        totalAmountVnd: order.total_amount_vnd,
        createdAt: order.created_at,
      })),
      items: itemRows.map((item) => {
        const product = item.product_id
          ? productsById.get(item.product_id.toString())
          : undefined;
        return {
          id: item.id,
          orderId: item.order_id,
          productId: item.product_id,
          menuThumbnailUrl: product?.menuThumbnailUrl ?? null,
          productNameZhSnapshot: item.product_name_zh_snapshot,
          productNameZh: product?.nameZh ?? null,
          productNameVi: product?.nameVi ?? null,
          productNameEn: product?.nameEn ?? null,
          remark: item.remark,
          unitPriceVnd: item.unit_price_vnd,
          quantity: item.quantity,
          productionNotifiedQuantity: item.production_notified_quantity,
          returnedQuantity: item.returned_quantity,
          subtotalVnd: item.subtotal_vnd,
          createdAt: item.created_at,
        };
      }),
      statusLogs: statusLogRows,
    });
  }

  build(source: DineInCanonicalSource): DineInCanonicalStateInternal {
    const ordersById = new Map(source.orders.map((order) => [order.id, order]));
    const grouped = new Map<string, DineInCanonicalLineInternal>();
    const blockers = new Set<string>();

    for (const order of source.orders) {
      if (order.orderType !== 'DINE_IN') blockers.add('NON_DINE_IN_ORDER');
      if (order.status === 'PENDING_ACCEPTANCE') blockers.add('UNACCEPTED_ORDER');
      if (!DINE_IN_CANONICAL_BILLABLE_STATUSES.has(order.status) && order.status !== 'CANCELLED') {
        blockers.add('UNSUPPORTED_ORDER_STATUS');
      }
    }

    for (const item of source.items) {
      const order = ordersById.get(item.orderId);
      const fullyReturned = item.quantity === 0 && (item.returnedQuantity ?? 0) > 0;
      if (!order || order.orderType !== 'DINE_IN' ||
        (!DINE_IN_CANONICAL_BILLABLE_STATUSES.has(order.status) && !(fullyReturned && order.status === 'CANCELLED'))) continue;
      if (item.quantity === 0 && !fullyReturned) continue;
      const remark = normalizeCanonicalText(item.remark);
      const optionSignature = '';
      const identity = item.productId
        ? `product:${item.productId.toString()}`
        : `historical:${normalizeCanonicalText(item.productNameZhSnapshot).toLocaleLowerCase('zh-Hans-CN')}`;
      const activeLineKey = canonicalLineKey({
        sessionId: source.session.id,
        identity,
        remark,
        unitPriceVnd: item.unitPriceVnd,
        optionSignature,
      });
      // Fully returned source rows never merge into or resurrect a new order of the same dish.
      const lineKey = fullyReturned ? `returned:${item.id}` : activeLineKey;
      const locked = order.status === 'COMPLETED' || order.status === 'DELIVERING';
      const current = grouped.get(lineKey) ?? {
        lineKey,
        productId: item.productId?.toString() ?? null,
        menuThumbnailUrl: item.menuThumbnailUrl ?? null,
        productNameZh: item.productNameZh ?? item.productNameZhSnapshot,
        productNameVi: item.productNameVi,
        productNameEn: item.productNameEn,
        remark,
        optionSignature,
        activeSince: item.createdAt.toISOString(),
        displayOrderKey: '',
        unitPriceVnd: item.unitPriceVnd.toString(),
        quantity: 0,
        returnedQuantity: 0,
        lockedQuantity: 0,
        unnotifiedQuantity: 0,
        adjustableQuantity: 0,
        subtotalVnd: '0',
        adjustability: 'LOCKED' as const,
        sourceSummary: { staffQuantity: 0, qrQuantity: 0 },
        rawItems: [],
      };
      current.quantity += item.quantity;
      current.returnedQuantity = (current.returnedQuantity ?? 0) + (item.returnedQuantity ?? 0);
      current.subtotalVnd = (BigInt(current.subtotalVnd) + item.subtotalVnd).toString();
      if (locked) current.lockedQuantity += item.quantity;
      else {
        current.adjustableQuantity += item.quantity;
        current.unnotifiedQuantity += Math.max(0, item.quantity - item.productionNotifiedQuantity);
      }
      if (order.createdByStaffId) current.sourceSummary.staffQuantity += item.quantity;
      else current.sourceSummary.qrQuantity += item.quantity;
      current.rawItems.push({
        itemId: item.id,
        orderId: item.orderId,
        orderStatus: order.status,
        quantity: item.quantity,
        productionNotifiedQuantity: item.productionNotifiedQuantity,
        returnedQuantity: item.returnedQuantity ?? 0,
        unitPriceVnd: item.unitPriceVnd,
        createdAt: item.createdAt,
      });
      grouped.set(lineKey, current);
    }

    const allLines = [...grouped.values()]
      .map((line) => {
        const rawItems = [...line.rawItems].sort(compareRawItems);
        const epoch = resolveCurrentActiveEpoch(line, source);
        const activeSince = epoch.at.toISOString();
        return {
          ...line,
          activeSince,
          displayOrderKey: `${activeSince}:${epoch.eventKey}:${line.lineKey}`,
          adjustability: line.quantity === 0 ? 'LOCKED' as const : resolveAdjustability(rawItems),
          rawItems,
        };
      })
      .sort(compareCanonicalLinesByActivation);
    const items = allLines.filter(line => line.quantity > 0);
    const returnedItems = allLines.filter(line => line.quantity === 0 && (line.returnedQuantity ?? 0) > 0);
    const originalAmountVnd = items.reduce(
      (sum, item) => sum + BigInt(item.subtotalVnd),
      0n,
    );
    const roundingEnabled = source.session.roundingAppliedByStaffId !== null;
    const settlement = calculateSettlementAdjustment({
      itemAmountVnd: originalAmountVnd,
      discountPayableRateBps: source.session.discountPayableRateBps,
      discountAmountVnd: source.session.discountPayableRateBps === null
        && source.session.discountAmountVnd > 0n
        ? source.session.discountAmountVnd
        : undefined,
      roundingEnabled,
    });
    const revisionPayload = {
      session: {
        id: source.session.id.toString(),
        merchantId: source.session.merchantId.toString(),
        tableId: source.session.tableId.toString(),
        status: source.session.status,
        openedAt: source.session.openedAt.toISOString(),
        openTableId: source.session.openTableId?.toString() ?? null,
        discountPayableRateBps: source.session.discountPayableRateBps,
        discountAmountVnd: source.session.discountAmountVnd.toString(),
        discountAppliedByStaffId: source.session.discountAppliedByStaffId?.toString() ?? null,
        roundingAmountVnd: source.session.roundingAmountVnd.toString(),
        roundingAppliedByStaffId: source.session.roundingAppliedByStaffId?.toString() ?? null,
      },
      orders: [...source.orders]
        .sort((left, right) => compareBigInt(left.id, right.id))
        .map((order) => ({
          id: order.id.toString(),
          status: order.status,
          orderType: order.orderType,
          userId: order.userId?.toString() ?? null,
          createdByStaffId: order.createdByStaffId?.toString() ?? null,
          itemAmountVnd: order.itemAmountVnd.toString(),
          deliveryFeeVnd: order.deliveryFeeVnd.toString(),
          totalAmountVnd: order.totalAmountVnd.toString(),
          createdAt: order.createdAt.toISOString(),
        })),
      items: [...source.items]
        .sort((left, right) => compareBigInt(left.id, right.id))
        .map((item) => ({
          id: item.id.toString(),
          orderId: item.orderId.toString(),
          productId: item.productId?.toString() ?? null,
          productNameZhSnapshot: item.productNameZhSnapshot,
          remark: normalizeCanonicalText(item.remark),
          unitPriceVnd: item.unitPriceVnd.toString(),
          quantity: item.quantity,
          returnedQuantity: item.returnedQuantity ?? 0,
          subtotalVnd: item.subtotalVnd.toString(),
          createdAt: item.createdAt.toISOString(),
        })),
    };
    return {
      orders: [...source.orders],
      sessionId: source.session.id.toString(),
      tableId: source.session.tableId.toString(),
      tableNo: source.session.tableNo,
      tableName: source.session.tableName,
      openedAt: source.session.openedAt.toISOString(),
      sessionStatus: source.session.status,
      revision: `dcs2:sha256:${sha256(stableStringify(revisionPayload))}`,
      items,
      returnedItems,
      totals: {
        originalAmountVnd: originalAmountVnd.toString(),
        discountPayableRateBps: settlement.discountPayableRateBps,
        discountAmountVnd: settlement.discountAmountVnd.toString(),
        roundingAmountVnd: settlement.roundingAmountVnd.toString(),
        payableAmountVnd: settlement.payableAmountVnd.toString(),
      },
      blockers: [...blockers].sort(),
      generatedAt: new Date().toISOString(),
    };
  }

  toPublicState(state: DineInCanonicalStateInternal) {
    const { orders: _orders, ...publicState } = state;
    return {
      ...publicState,
      items: state.items.map(({ rawItems: _rawItems, ...item }) => item),
      returnedItems: (state.returnedItems ?? []).map(({ rawItems: _rawItems, ...item }) => item),
    };
  }

  assertOpenDineInState(state: DineInCanonicalStateInternal) {
    if (state.sessionStatus !== 'OPEN') {
      throw new ConflictException({
        code: 'TABLE_SESSION_EXTERNALLY_CLOSED',
        message: '桌账已关闭，请刷新桌台状态。',
        latestState: this.toPublicState(state),
      });
    }
    if (state.blockers.includes('NON_DINE_IN_ORDER')) {
      throw new ConflictException({
        code: 'TABLE_SESSION_HAS_NON_DINE_IN_ORDERS',
        message: '桌账包含非堂食订单，无法执行堂食对账。',
      });
    }
  }
}

export function normalizeCanonicalText(value: string | null | undefined) {
  return (value ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ');
}

export function canonicalLineKey(input: {
  sessionId: bigint;
  identity: string;
  remark: string;
  unitPriceVnd: bigint;
  optionSignature: string;
}) {
  return `dline:sha256:${sha256(stableStringify({
    sessionId: input.sessionId.toString(),
    identity: input.identity,
    remark: input.remark,
    unitPriceVnd: input.unitPriceVnd.toString(),
    optionSignature: input.optionSignature,
  }))}`;
}

export function canonicalPayloadHash(value: unknown) {
  return sha256(stableStringify(value));
}

function resolveAdjustability(
  rawItems: DineInCanonicalLineInternal['rawItems'],
): DineInCanonicalAdjustability {
  if (rawItems.some((item) => item.orderStatus === 'PENDING_ACCEPTANCE')) return 'DECREASE';
  if (rawItems.some((item) => ['ACCEPTED', 'PREPARING', 'READY'].includes(item.orderStatus))) return 'RETURN';
  return 'LOCKED';
}

function compareRawItems(
  left: DineInCanonicalLineInternal['rawItems'][number],
  right: DineInCanonicalLineInternal['rawItems'][number],
) {
  const rank = (status: OrderStatus) => status === 'PENDING_ACCEPTANCE' ? 0
    : status === 'ACCEPTED' ? 1
      : status === 'PREPARING' ? 2
        : status === 'READY' ? 3
          : 4;
  return rank(left.orderStatus) - rank(right.orderStatus)
    || compareBigInt(left.orderId, right.orderId)
    || compareBigInt(left.itemId, right.itemId);
}

function compareCanonicalLinesByActivation(
  left: DineInCanonicalLineInternal,
  right: DineInCanonicalLineInternal,
) {
  return left.activeSince.localeCompare(right.activeSince)
    || left.displayOrderKey.localeCompare(right.displayOrderKey)
    || left.lineKey.localeCompare(right.lineKey);
}

type CanonicalEpochEvent = {
  at: Date;
  eventKey: string;
  kind: 'POSITIVE' | 'ZERO' | 'ACTIVATED';
};

/**
 * Reconstruct the current positive epoch instead of using the oldest surviving
 * raw contribution. Removing one contribution while the aggregate stays
 * positive must not move the line; only a real aggregate 0 -> positive starts
 * a new epoch.
 */
function resolveCurrentActiveEpoch(
  line: DineInCanonicalLineInternal,
  source: DineInCanonicalSource,
) {
  const events: CanonicalEpochEvent[] = line.rawItems.map((item) => ({
    at: item.createdAt,
    eventKey: `item:${item.itemId.toString().padStart(20, '0')}`,
    kind: 'POSITIVE',
  }));
  const ordersById = new Map(source.orders.map((order) => [order.id, order]));
  let hasAuditedPositive = false;

  for (const log of source.statusLogs) {
    const metadata = jsonRecord(log.metadata);
    const lineChanges = Array.isArray(metadata.lineChanges)
      ? metadata.lineChanges
      : [];
    for (const rawChange of lineChanges) {
      const change = jsonRecord(rawChange);
      if (change.lineKey !== line.lineKey) continue;
      const beforeQuantity = jsonInteger(change.beforeQuantity);
      const afterQuantity = jsonInteger(change.afterQuantity);
      if (beforeQuantity === null || afterQuantity === null) continue;
      if (beforeQuantity === 0 && afterQuantity > 0) {
        events.push({
          at: log.createdAt,
          eventKey: `log:${log.id.toString().padStart(20, '0')}`,
          kind: 'ACTIVATED',
        });
        hasAuditedPositive = true;
      } else if (beforeQuantity > 0 && afterQuantity === 0) {
        events.push({
          at: log.createdAt,
          eventKey: `log:${log.id.toString().padStart(20, '0')}`,
          kind: 'ZERO',
        });
      }
    }

    const addedItems = Array.isArray(metadata.printDeltaItems)
      ? metadata.printDeltaItems
      : Array.isArray(metadata.items)
        ? metadata.items
        : [];
    for (const rawItem of addedItems) {
      const item = jsonRecord(rawItem);
      if (!additionMatchesLine(item, line, source.session.id)) continue;
      events.push({
        at: log.createdAt,
        eventKey: `log:${log.id.toString().padStart(20, '0')}`,
        kind: 'POSITIVE',
      });
      hasAuditedPositive = true;
    }
  }

  // V2.0/V2.1 adjustment logs identify deleted raw contributions by lineKey,
  // while their original Order still preserves a deterministic creation time.
  // Use that only as a compatibility fallback when no audited add event exists.
  if (!hasAuditedPositive) {
    for (const log of source.statusLogs) {
      const metadata = jsonRecord(log.metadata);
      if (metadata.lineKey !== line.lineKey) continue;
      const order = ordersById.get(log.orderId);
      if (!order) continue;
      events.push({
        at: order.createdAt,
        eventKey: `order:${order.id.toString().padStart(20, '0')}`,
        kind: 'POSITIVE',
      });
    }
  }

  events.sort((left, right) => left.at.getTime() - right.at.getTime()
    || left.eventKey.localeCompare(right.eventKey)
    || left.kind.localeCompare(right.kind));
  let epoch: CanonicalEpochEvent | null = null;
  for (const event of events) {
    if (event.kind === 'ZERO') epoch = null;
    else if (event.kind === 'ACTIVATED' || epoch === null) epoch = event;
  }
  return epoch ?? {
    at: line.rawItems[0]!.createdAt,
    eventKey: `item:${line.rawItems[0]!.itemId.toString().padStart(20, '0')}`,
    kind: 'POSITIVE' as const,
  };
}

function additionMatchesLine(
  item: Record<string, unknown>,
  line: DineInCanonicalLineInternal,
  sessionId: bigint,
) {
  const productId = typeof item.productId === 'string'
    ? item.productId
    : typeof item.productId === 'number'
      ? String(item.productId)
      : null;
  const unitPrice = typeof item.unitPriceVnd === 'string'
    ? item.unitPriceVnd
    : typeof item.unitPriceVnd === 'number'
      ? String(item.unitPriceVnd)
      : null;
  if (!productId || !/^\d+$/.test(productId) || !unitPrice || !/^\d+$/.test(unitPrice)) {
    return false;
  }
  return canonicalLineKey({
    sessionId,
    identity: `product:${productId}`,
    remark: normalizeCanonicalText(typeof item.remark === 'string' ? item.remark : ''),
    unitPriceVnd: BigInt(unitPrice),
    optionSignature: normalizeCanonicalText(
      typeof item.optionSignature === 'string' ? item.optionSignature : '',
    ),
  }) === line.lineKey;
}

function jsonRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      return jsonRecord(JSON.parse(value));
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function jsonInteger(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function compareBigInt(left: bigint, right: bigint) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
