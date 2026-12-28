import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ALWAYS_ON,
  FEATURE_CODES,
  FEATURE_LABELS,
  FeatureCode,
  normalizeFeatures,
} from './features';
import { graceEndsAt, subscriptionState, SubscriptionState } from './subscription-state';

export type Entitlements = {
  tenantId: string;
  tenantStatus: string;
  isPlatform: boolean;
  managed: boolean;
  state: SubscriptionState;
  readOnly: boolean;
  plan: {
    id: string;
    code: string;
    name: string;
    maxBranches: number | null;
    maxPosDevices: number | null;
  } | null;
  subscription: {
    id: string;
    billingCycle: string;
    status: string;
    startAt: Date;
    endAt: Date;
    graceDays: number;
    graceEndsAt: Date;
  } | null;
  features: Record<FeatureCode, boolean>;
};

type LimitKind = 'BRANCH' | 'POS_DEVICE';

@Injectable()
export class EntitlementsService {
  constructor(private readonly prisma: PrismaService) {}

  async forTenant(tenantId: string, now = new Date()): Promise<Entitlements> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      include: {
        featureFlags: true,
        subscriptions: {
          where: { isCurrent: true },
          include: { plan: { include: { featureFlags: true } } },
          take: 1,
        },
      },
    });
    if (!tenant) throw new NotFoundException('Không tìm thấy tenant');
    const sub = tenant.subscriptions[0] ?? null;
    const state = subscriptionState(sub, now);

    // Precedence: tenant override → plan flag row → plan features_json; unmanaged tenants get everything.
    const features = {} as Record<FeatureCode, boolean>;
    const planDefaults = sub ? normalizeFeatures(sub.plan.featuresJson) : [...FEATURE_CODES];
    for (const code of FEATURE_CODES) {
      let enabled = planDefaults.includes(code);
      const planFlag = sub?.plan.featureFlags.find((f) => f.featureCode === code);
      if (planFlag) enabled = planFlag.enabled;
      const tenantFlag = tenant.featureFlags.find((f) => f.featureCode === code);
      if (tenantFlag) enabled = tenantFlag.enabled;
      if (ALWAYS_ON.includes(code)) enabled = true;
      features[code] = enabled;
    }

    return {
      tenantId,
      tenantStatus: tenant.status,
      isPlatform: tenant.isPlatform,
      managed: !!sub,
      state,
      readOnly: state === 'READ_ONLY',
      plan: sub
        ? {
            id: sub.plan.id,
            code: sub.plan.code,
            name: sub.plan.name,
            maxBranches: sub.plan.maxBranches,
            maxPosDevices: sub.plan.maxPosDevices,
          }
        : null,
      subscription: sub
        ? {
            id: sub.id,
            billingCycle: sub.billingCycle,
            status: sub.status,
            startAt: sub.startAt,
            endAt: sub.endAt,
            graceDays: sub.graceDays,
            graceEndsAt: graceEndsAt(sub.endAt, sub.graceDays),
          }
        : null,
      features,
    };
  }

  async assertFeature(tenantId: string, feature: FeatureCode) {
    const ent = await this.forTenant(tenantId);
    if (!ent.features[feature]) throw featureDisabled(feature);
    return ent;
  }

  /** BR-21 for write routes without a JWT (attendance kiosk), which the policy interceptor cannot see. */
  async assertPublicWrite(tenantId: string, feature: FeatureCode) {
    const ent = await this.forTenant(tenantId);
    if (ent.isPlatform) return ent;
    if (ent.tenantStatus !== 'ACTIVE') throw tenantLocked();
    if (!ent.features[feature]) throw featureDisabled(feature);
    if (ent.readOnly) throw subscriptionReadOnly();
    return ent;
  }

  async isEnabled(tenantId: string, feature: FeatureCode) {
    return (await this.forTenant(tenantId)).features[feature];
  }

  /**
   * BR-21: runs `create` in one transaction with the limit check, serialized per tenant by an
   * advisory lock, so parallel requests cannot all pass the count and exceed the plan.
   */
  async withinLimit<T>(tenantId: string, kind: LimitKind, create: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saas-limit:${tenantId}`}))`;
      await this.assertCanAdd(tenantId, kind, tx);
      return create(tx);
    });
  }

  /** BR-21: plan limits are enforced server-side with an upgrade hint. */
  async assertCanAdd(tenantId: string, kind: LimitKind, db: Prisma.TransactionClient = this.prisma) {
    const ent = await this.forTenant(tenantId);
    if (!ent.plan) return;
    const limit = kind === 'BRANCH' ? ent.plan.maxBranches : ent.plan.maxPosDevices;
    if (limit === null || limit === undefined) return;
    const current =
      kind === 'BRANCH'
        ? await db.branch.count({ where: { tenantId, status: 'ACTIVE' } })
        : await db.device.count({ where: { tenantId, type: 'POS', isActive: true } });
    if (current < limit) return;

    const plans = await this.prisma.saasPlan.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
    const suggested = plans.find((p) => {
      const cap = kind === 'BRANCH' ? p.maxBranches : p.maxPosDevices;
      return cap === null || cap > limit;
    });
    const noun = kind === 'BRANCH' ? 'chi nhánh' : 'máy POS';
    const suggestedCap = suggested
      ? (kind === 'BRANCH' ? suggested.maxBranches : suggested.maxPosDevices) ?? 'không giới hạn'
      : null;
    throw new ForbiddenException({
      statusCode: 403,
      code: 'PLAN_LIMIT',
      limitType: kind,
      limit,
      current,
      message: suggested
        ? `Gói ${ent.plan.name} cho phép tối đa ${limit} ${noun}. Nâng cấp lên gói ${suggested.name} (${suggestedCap} ${noun}) để thêm.`
        : `Gói ${ent.plan.name} cho phép tối đa ${limit} ${noun}.`,
      suggestedPlan: suggested
        ? {
            code: suggested.code,
            name: suggested.name,
            maxBranches: suggested.maxBranches,
            maxPosDevices: suggested.maxPosDevices,
          }
        : null,
    });
  }
}

export function tenantLocked() {
  return new ForbiddenException({
    statusCode: 403,
    code: 'TENANT_LOCKED',
    message: 'Tài khoản cửa hàng đang bị khoá. Vui lòng liên hệ PTT để được hỗ trợ.',
  });
}

export function subscriptionReadOnly() {
  return new ForbiddenException({
    statusCode: 403,
    code: 'SUBSCRIPTION_READ_ONLY',
    message:
      'Thuê bao đã hết hạn quá thời gian ân hạn — hệ thống chuyển sang chế độ chỉ xem. Dữ liệu vẫn được giữ nguyên; vui lòng gia hạn để tiếp tục bán hàng.',
  });
}

export function featureDisabled(feature: FeatureCode) {
  return new ForbiddenException({
    statusCode: 403,
    code: 'FEATURE_DISABLED',
    feature,
    message: `Module ${FEATURE_LABELS[feature]} chưa được bật cho gói dịch vụ của bạn`,
  });
}
