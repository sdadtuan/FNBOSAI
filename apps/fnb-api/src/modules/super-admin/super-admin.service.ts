import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BillingCycle, Prisma, SaasPlan } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../core/audit/audit.service';
import { AuthUser } from '../../common/types';
import { EntitlementsService } from '../saas/entitlements.service';
import { FEATURE_CODES, isFeatureCode, normalizeFeatures } from '../saas/features';
import {
  addCycle,
  annualValue,
  graceEndsAt,
  round2,
  subscriptionState,
} from '../saas/subscription-state';
import { applySampleTemplate, provisionRoles, SampleKind } from './tenant-template';
import {
  AdjustSubscriptionDto,
  ChangeSubscriptionDto,
  OnboardTenantDto,
  PayInvoiceDto,
  PlanDto,
  TenantStatusDto,
  UpdatePlanDto,
  UpdateTenantDto,
} from './dto';

type Tx = Prisma.TransactionClient;
const DAY_MS = 86_400_000;

function generatePassword() {
  return `Ptt-${randomBytes(6).toString('base64url')}9a`;
}

function invoiceNo(now = new Date()) {
  const ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  return `SAAS-${ym}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

@Injectable()
export class SuperAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly entitlements: EntitlementsService,
  ) {}

  private async platformTenantId(admin: AuthUser) {
    return admin.tenantId;
  }

  private async findPlan(code: string, tx: Tx | PrismaService = this.prisma) {
    const plan = await tx.saasPlan.findUnique({ where: { code } });
    if (!plan || !plan.isActive) throw new BadRequestException('Gói dịch vụ không tồn tại hoặc đã ngừng');
    return plan;
  }

  private async ensureTenant(id: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id } });
    if (!tenant || tenant.isPlatform) throw new NotFoundException('Không tìm thấy tenant');
    return tenant;
  }

  private async createSubscription(
    tx: Tx,
    input: {
      tenantId: string;
      plan: SaasPlan;
      billingCycle: BillingCycle;
      trial: boolean;
      actorId: string;
      note?: string;
      now?: Date;
    },
  ) {
    const now = input.now ?? new Date();
    await tx.tenantSubscription.updateMany({
      where: { tenantId: input.tenantId, isCurrent: true },
      data: { isCurrent: false },
    });
    const price = input.trial
      ? 0
      : Number(input.billingCycle === 'YEARLY' ? input.plan.priceYearly : input.plan.priceMonthly);
    const endAt = input.trial
      ? new Date(now.getTime() + input.plan.trialDays * DAY_MS)
      : addCycle(now, input.billingCycle);
    const subscription = await tx.tenantSubscription.create({
      data: {
        tenantId: input.tenantId,
        planId: input.plan.id,
        billingCycle: input.billingCycle,
        status: input.trial ? 'TRIAL' : 'ACTIVE',
        price,
        startAt: now,
        endAt,
        graceDays: input.plan.graceDays,
        isCurrent: true,
        note: input.note,
        createdById: input.actorId,
      },
    });
    const invoice = input.trial
      ? null
      : await tx.saasInvoice.create({
          data: {
            tenantId: input.tenantId,
            subscriptionId: subscription.id,
            invoiceNo: invoiceNo(now),
            periodStart: now,
            periodEnd: endAt,
            amount: price,
            issuedAt: now,
          },
        });
    return { subscription, invoice };
  }

  // ---------- Dashboard (FN-2006) ----------

  async dashboard(now = new Date()) {
    const tenants = await this.prisma.tenant.findMany({
      where: { isPlatform: false },
      include: {
        subscriptions: { where: { isCurrent: true }, include: { plan: true }, take: 1 },
      },
      orderBy: { code: 'asc' },
    });
    let arr = 0;
    const counts = { total: tenants.length, active: 0, trial: 0, grace: 0, expired: 0, suspended: 0, cancelled: 0, unmanaged: 0 };
    const breakdown: {
      tenantId: string; code: string; name: string; planCode: string; billingCycle: BillingCycle;
      price: number; mrr: number;
    }[] = [];
    const byPlan: Record<string, { planCode: string; planName: string; tenants: number; mrr: number }> = {};
    const since = new Date(now.getTime() - 30 * DAY_MS);
    let churned30d = 0;

    for (const t of tenants) {
      const sub = t.subscriptions[0];
      const state = subscriptionState(sub, now);
      if (t.status === 'SUSPENDED') counts.suspended++;
      else if (t.status === 'CANCELLED') counts.cancelled++;
      else if (state === 'UNMANAGED') counts.unmanaged++;
      else if (state === 'TRIAL') counts.trial++;
      else if (state === 'READ_ONLY') counts.expired++;
      else {
        counts.active++;
        if (state === 'GRACE') counts.grace++;
      }

      if (t.status === 'CANCELLED' && t.updatedAt >= since) churned30d++;
      else if (sub && state === 'READ_ONLY' && graceEndsAt(sub.endAt, sub.graceDays) >= since) churned30d++;

      // MRR counts only paying, non-trial subscriptions still in service (active or grace).
      const paying =
        t.status === 'ACTIVE' && sub && sub.status !== 'TRIAL' && (state === 'ACTIVE' || state === 'GRACE');
      if (!paying || !sub) continue;
      const price = Number(sub.price);
      if (price <= 0) continue;
      const annual = annualValue({ billingCycle: sub.billingCycle, price });
      arr += annual;
      const mrr = round2(annual / 12);
      breakdown.push({
        tenantId: t.id, code: t.code, name: t.name, planCode: sub.plan.code,
        billingCycle: sub.billingCycle, price, mrr,
      });
      const bucket = (byPlan[sub.plan.code] ??= { planCode: sub.plan.code, planName: sub.plan.name, tenants: 0, mrr: 0 });
      bucket.tenants++;
      bucket.mrr = round2(bucket.mrr + mrr);
    }

    const outstanding = await this.prisma.saasInvoice.aggregate({
      where: { status: 'ISSUED' },
      _sum: { amount: true },
      _count: true,
    });
    const churnBase = counts.active + churned30d;
    return {
      asOf: now,
      mrr: round2(arr / 12),
      arr: round2(arr),
      method: 'MRR = Σ phí thuê bao quy đổi theo tháng (gói năm ÷ 12) của tenant đang trả phí, không tính dùng thử/khoá/hết hạn',
      counts,
      churn30d: { churned: churned30d, rate: churnBase ? round2((churned30d / churnBase) * 100) : 0 },
      byPlan: Object.values(byPlan),
      breakdown,
      outstandingInvoices: { count: outstanding._count, amount: Number(outstanding._sum.amount ?? 0) },
    };
  }

  // ---------- Plans (FN-2002) ----------

  listPlans() {
    return this.prisma.saasPlan.findMany({
      orderBy: { sortOrder: 'asc' },
      include: { featureFlags: true, _count: { select: { subscriptions: { where: { isCurrent: true } } } } },
    });
  }

  async createPlan(admin: AuthUser, dto: PlanDto) {
    const exists = await this.prisma.saasPlan.findUnique({ where: { code: dto.code } });
    if (exists) throw new ConflictException('Mã gói đã tồn tại');
    const plan = await this.prisma.saasPlan.create({
      data: {
        code: dto.code,
        name: dto.name,
        priceMonthly: dto.priceMonthly,
        priceYearly: dto.priceYearly,
        maxBranches: dto.maxBranches ?? null,
        maxPosDevices: dto.maxPosDevices ?? null,
        featuresJson: normalizeFeatures(dto.features),
        trialDays: dto.trialDays ?? 14,
        graceDays: dto.graceDays ?? 7,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    await this.audit.append({
      tenantId: await this.platformTenantId(admin),
      actorId: admin.sub,
      action: 'SAAS_PLAN_CREATE',
      entityType: 'SaasPlan',
      entityId: plan.id,
      afterJson: plan as unknown as Prisma.InputJsonValue,
    });
    return plan;
  }

  /** Price changes apply to the next subscription period; current subscriptions keep their snapshot price. */
  async updatePlan(admin: AuthUser, id: string, dto: UpdatePlanDto) {
    const before = await this.prisma.saasPlan.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Không tìm thấy gói');
    const plan = await this.prisma.saasPlan.update({
      where: { id },
      data: {
        name: dto.name,
        priceMonthly: dto.priceMonthly,
        priceYearly: dto.priceYearly,
        maxBranches: dto.maxBranches === undefined ? undefined : dto.maxBranches,
        maxPosDevices: dto.maxPosDevices === undefined ? undefined : dto.maxPosDevices,
        featuresJson: dto.features ? normalizeFeatures(dto.features) : undefined,
        trialDays: dto.trialDays,
        graceDays: dto.graceDays,
        isActive: dto.isActive,
      },
    });
    await this.audit.append({
      tenantId: await this.platformTenantId(admin),
      actorId: admin.sub,
      action: 'SAAS_PLAN_UPDATE',
      entityType: 'SaasPlan',
      entityId: id,
      beforeJson: before as unknown as Prisma.InputJsonValue,
      afterJson: plan as unknown as Prisma.InputJsonValue,
    });
    return plan;
  }

  async setPlanFeature(admin: AuthUser, planId: string, featureCode: string, enabled: boolean | null | undefined) {
    if (!isFeatureCode(featureCode)) throw new BadRequestException('Mã tính năng không hợp lệ');
    const plan = await this.prisma.saasPlan.findUnique({ where: { id: planId } });
    if (!plan) throw new NotFoundException('Không tìm thấy gói');
    const row =
      enabled === null || enabled === undefined
        ? await this.prisma.featureFlag.deleteMany({ where: { planId, featureCode } })
        : await this.prisma.featureFlag.upsert({
            where: { planId_featureCode: { planId, featureCode } },
            update: { enabled, updatedById: admin.sub },
            create: { planId, featureCode, enabled, updatedById: admin.sub },
          });
    await this.audit.append({
      tenantId: await this.platformTenantId(admin),
      actorId: admin.sub,
      action: 'SAAS_PLAN_FEATURE_SET',
      entityType: 'SaasPlan',
      entityId: planId,
      afterJson: { featureCode, enabled: enabled ?? null },
    });
    return row;
  }

  // ---------- Tenants (FN-2001, FN-2009) ----------

  async listTenants(now = new Date()) {
    const tenants = await this.prisma.tenant.findMany({
      where: { isPlatform: false },
      include: {
        subscriptions: { where: { isCurrent: true }, include: { plan: true }, take: 1 },
        _count: { select: { branches: true, employees: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    const devices = await this.prisma.device.groupBy({
      by: ['tenantId'],
      where: { type: 'POS', isActive: true },
      _count: true,
    });
    const deviceCount = new Map(devices.map((d) => [d.tenantId, d._count]));
    return tenants.map((t) => {
      const sub = t.subscriptions[0];
      return {
        id: t.id,
        code: t.code,
        name: t.name,
        status: t.status,
        createdAt: t.createdAt,
        state: subscriptionState(sub, now),
        plan: sub ? { code: sub.plan.code, name: sub.plan.name } : null,
        billingCycle: sub?.billingCycle ?? null,
        endAt: sub?.endAt ?? null,
        graceEndsAt: sub ? graceEndsAt(sub.endAt, sub.graceDays) : null,
        branches: t._count.branches,
        employees: t._count.employees,
        posDevices: deviceCount.get(t.id) ?? 0,
      };
    });
  }

  async getTenant(id: string) {
    const tenant = await this.ensureTenant(id);
    const [entitlements, subscriptions, invoices, featureFlags, supportSessions, branches, posDevices, employees, recentErrors] =
      await Promise.all([
        this.entitlements.forTenant(id),
        this.prisma.tenantSubscription.findMany({
          where: { tenantId: id },
          include: { plan: { select: { code: true, name: true } } },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.saasInvoice.findMany({ where: { tenantId: id }, orderBy: { issuedAt: 'desc' }, take: 50 }),
        this.prisma.featureFlag.findMany({ where: { tenantId: id } }),
        this.prisma.supportSession.findMany({ where: { tenantId: id }, orderBy: { createdAt: 'desc' }, take: 20 }),
        this.prisma.branch.findMany({
          where: { tenantId: id },
          select: { id: true, code: true, name: true, status: true },
          orderBy: { code: 'asc' },
        }),
        this.prisma.device.count({ where: { tenantId: id, type: 'POS', isActive: true } }),
        this.prisma.employee.count({ where: { tenantId: id, isActive: true } }),
        // Operational health only (failed logins, print failures) — no sales data without a support session.
        this.prisma.auditLog.findMany({
          where: { tenantId: id, action: { in: ['AUTH_LOGIN_FAIL', 'PRINT_JOB_FAILED', 'SUPPORT_DATA_ACCESS_DENIED'] } },
          select: { id: true, action: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
      ]);
    return {
      tenant,
      entitlements,
      subscriptions,
      invoices,
      featureFlags,
      supportSessions,
      usage: { branches, posDevices, employees },
      recentErrors,
    };
  }

  async onboard(admin: AuthUser, dto: OnboardTenantDto) {
    const code = dto.code.toUpperCase();
    if (await this.prisma.tenant.findUnique({ where: { code } })) {
      throw new ConflictException('Mã tenant đã tồn tại');
    }
    const plan = await this.findPlan(dto.planCode);
    const password = dto.ownerPassword ?? generatePassword();
    const passwordHash = await bcrypt.hash(password, 10);
    const result = await this.prisma.$transaction(
      async (tx) => {
        const tenant = await tx.tenant.create({ data: { code, name: dto.name, status: 'ACTIVE' } });
        await provisionRoles(tx, tenant.id);
        const branch = await tx.branch.create({
          data: { tenantId: tenant.id, code: dto.branchCode, name: dto.branchName, address: dto.branchAddress },
        });
        await tx.branchSetting.create({ data: { tenantId: tenant.id, branchId: branch.id } });
        await tx.warehouse.create({
          data: { tenantId: tenant.id, branchId: branch.id, name: `Kho ${branch.code}`, isDefault: true },
        });
        const owner = await tx.employee.create({
          data: {
            tenantId: tenant.id,
            email: dto.ownerEmail.toLowerCase(),
            fullName: dto.ownerFullName,
            passwordHash,
            roleCode: 'OWNER',
            isActive: true,
          },
        });
        await tx.employeeBranch.create({ data: { tenantId: tenant.id, employeeId: owner.id, branchId: branch.id } });
        const { subscription, invoice } = await this.createSubscription(tx, {
          tenantId: tenant.id,
          plan,
          billingCycle: dto.billingCycle,
          trial: !!dto.trial,
          actorId: admin.sub,
          note: 'Onboarding',
        });
        const sample =
          dto.sampleData && dto.sampleData !== 'none'
            ? await applySampleTemplate(tx, tenant.id, dto.sampleData)
            : null;
        return { tenant, branch, owner, subscription, invoice, sample };
      },
      { timeout: 30_000 },
    );
    await this.audit.append({
      tenantId: result.tenant.id,
      branchId: result.branch.id,
      actorId: admin.sub,
      action: 'TENANT_ONBOARD',
      entityType: 'Tenant',
      entityId: result.tenant.id,
      afterJson: {
        code,
        planCode: plan.code,
        billingCycle: dto.billingCycle,
        trial: !!dto.trial,
        ownerEmail: result.owner.email,
        sample: result.sample?.kind ?? null,
      },
    });
    return {
      tenant: result.tenant,
      branch: result.branch,
      owner: { id: result.owner.id, email: result.owner.email, fullName: result.owner.fullName },
      // Shown once to the super admin; only the bcrypt hash is stored.
      initialPassword: dto.ownerPassword ? undefined : password,
      subscription: result.subscription,
      invoice: result.invoice,
      sample: result.sample,
    };
  }

  async updateTenant(admin: AuthUser, id: string, dto: UpdateTenantDto) {
    const before = await this.ensureTenant(id);
    const tenant = await this.prisma.tenant.update({ where: { id }, data: { name: dto.name } });
    await this.audit.append({
      tenantId: id,
      actorId: admin.sub,
      action: 'TENANT_UPDATE',
      entityType: 'Tenant',
      entityId: id,
      beforeJson: { name: before.name },
      afterJson: { name: tenant.name },
    });
    return tenant;
  }

  /** Locking blocks sign-in and API use but never deletes tenant data (FN-2001). */
  async setStatus(admin: AuthUser, id: string, dto: TenantStatusDto) {
    const before = await this.ensureTenant(id);
    const tenant = await this.prisma.tenant.update({ where: { id }, data: { status: dto.status } });
    if (dto.status === 'CANCELLED') {
      await this.prisma.tenantSubscription.updateMany({
        where: { tenantId: id, isCurrent: true },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
    }
    await this.audit.append({
      tenantId: id,
      actorId: admin.sub,
      action: 'TENANT_STATUS_CHANGE',
      entityType: 'Tenant',
      entityId: id,
      beforeJson: { status: before.status },
      afterJson: { status: tenant.status, reason: dto.reason },
    });
    return tenant;
  }

  async applySample(admin: AuthUser, id: string, kind: SampleKind) {
    await this.ensureTenant(id);
    const result = await this.prisma.$transaction((tx) => applySampleTemplate(tx, id, kind), { timeout: 30_000 });
    await this.audit.append({
      tenantId: id,
      actorId: admin.sub,
      action: 'TENANT_SAMPLE_DATA',
      entityType: 'Tenant',
      entityId: id,
      afterJson: result as unknown as Prisma.InputJsonValue,
    });
    return result;
  }

  async setTenantFeature(admin: AuthUser, tenantId: string, featureCode: string, enabled: boolean | null | undefined) {
    if (!isFeatureCode(featureCode)) {
      throw new BadRequestException(`Mã tính năng không hợp lệ (${FEATURE_CODES.join(', ')})`);
    }
    await this.ensureTenant(tenantId);
    if (enabled === null || enabled === undefined) {
      await this.prisma.featureFlag.deleteMany({ where: { tenantId, featureCode } });
    } else {
      await this.prisma.featureFlag.upsert({
        where: { tenantId_featureCode: { tenantId, featureCode } },
        update: { enabled, updatedById: admin.sub },
        create: { tenantId, featureCode, enabled, updatedById: admin.sub },
      });
    }
    await this.audit.append({
      tenantId,
      actorId: admin.sub,
      action: 'FEATURE_FLAG_SET',
      entityType: 'FeatureFlag',
      afterJson: { featureCode, enabled: enabled ?? null },
    });
    return this.entitlements.forTenant(tenantId);
  }

  // ---------- Subscriptions & invoices (FN-2003) ----------

  async changeSubscription(admin: AuthUser, tenantId: string, dto: ChangeSubscriptionDto) {
    await this.ensureTenant(tenantId);
    const plan = await this.findPlan(dto.planCode);
    const before = await this.prisma.tenantSubscription.findFirst({
      where: { tenantId, isCurrent: true },
      include: { plan: true },
    });
    const result = await this.prisma.$transaction((tx) =>
      this.createSubscription(tx, {
        tenantId,
        plan,
        billingCycle: dto.billingCycle,
        trial: !!dto.trial,
        actorId: admin.sub,
        note: dto.note,
      }),
    );
    const [branches, posDevices] = await Promise.all([
      this.prisma.branch.count({ where: { tenantId, status: 'ACTIVE' } }),
      this.prisma.device.count({ where: { tenantId, type: 'POS', isActive: true } }),
    ]);
    const warnings: string[] = [];
    if (plan.maxBranches !== null && branches > plan.maxBranches) {
      warnings.push(`Tenant đang có ${branches} chi nhánh, vượt giới hạn ${plan.maxBranches} của gói ${plan.name}; không thể thêm chi nhánh mới.`);
    }
    if (plan.maxPosDevices !== null && posDevices > plan.maxPosDevices) {
      warnings.push(`Tenant đang có ${posDevices} máy POS, vượt giới hạn ${plan.maxPosDevices} của gói ${plan.name}.`);
    }
    await this.audit.append({
      tenantId,
      actorId: admin.sub,
      action: 'SUBSCRIPTION_CHANGE',
      entityType: 'TenantSubscription',
      entityId: result.subscription.id,
      beforeJson: before
        ? { planCode: before.plan.code, billingCycle: before.billingCycle, endAt: before.endAt.toISOString() }
        : null,
      afterJson: {
        planCode: plan.code,
        billingCycle: dto.billingCycle,
        trial: !!dto.trial,
        endAt: result.subscription.endAt.toISOString(),
      },
    });
    return { ...result, warnings };
  }

  async renew(admin: AuthUser, tenantId: string, cycles = 1) {
    await this.ensureTenant(tenantId);
    const sub = await this.prisma.tenantSubscription.findFirst({
      where: { tenantId, isCurrent: true },
      include: { plan: true },
    });
    if (!sub) throw new BadRequestException('Tenant chưa có thuê bao');
    const now = new Date();
    const periodStart = sub.endAt > now ? sub.endAt : now;
    const periodEnd = addCycle(periodStart, sub.billingCycle, cycles);
    const unit = Number(sub.billingCycle === 'YEARLY' ? sub.plan.priceYearly : sub.plan.priceMonthly);
    const amount = unit * cycles;
    const result = await this.prisma.$transaction(async (tx) => {
      const subscription = await tx.tenantSubscription.update({
        where: { id: sub.id },
        data: { endAt: periodEnd, status: 'ACTIVE', price: unit, cancelledAt: null },
      });
      const invoice = await tx.saasInvoice.create({
        data: {
          tenantId,
          subscriptionId: sub.id,
          invoiceNo: invoiceNo(now),
          periodStart,
          periodEnd,
          amount,
          issuedAt: now,
        },
      });
      return { subscription, invoice };
    });
    await this.audit.append({
      tenantId,
      actorId: admin.sub,
      action: 'SUBSCRIPTION_RENEW',
      entityType: 'TenantSubscription',
      entityId: sub.id,
      beforeJson: { endAt: sub.endAt.toISOString(), status: sub.status },
      afterJson: { endAt: periodEnd.toISOString(), cycles, amount },
    });
    return result;
  }

  async adjustSubscription(admin: AuthUser, tenantId: string, dto: AdjustSubscriptionDto) {
    await this.ensureTenant(tenantId);
    const sub = await this.prisma.tenantSubscription.findFirst({ where: { tenantId, isCurrent: true } });
    if (!sub) throw new BadRequestException('Tenant chưa có thuê bao');
    const updated = await this.prisma.tenantSubscription.update({
      where: { id: sub.id },
      data: {
        endAt: dto.endAt ? new Date(dto.endAt) : undefined,
        graceDays: dto.graceDays,
        note: dto.note,
      },
    });
    await this.audit.append({
      tenantId,
      actorId: admin.sub,
      action: 'SUBSCRIPTION_ADJUST',
      entityType: 'TenantSubscription',
      entityId: sub.id,
      beforeJson: { endAt: sub.endAt.toISOString(), graceDays: sub.graceDays },
      afterJson: { endAt: updated.endAt.toISOString(), graceDays: updated.graceDays, note: dto.note },
    });
    return updated;
  }

  listInvoices(tenantId?: string, status?: string) {
    return this.prisma.saasInvoice.findMany({
      where: {
        ...(tenantId ? { tenantId } : {}),
        ...(status === 'ISSUED' || status === 'PAID' || status === 'VOID' ? { status } : {}),
      },
      include: { tenant: { select: { code: true, name: true } } },
      orderBy: { issuedAt: 'desc' },
      take: 200,
    });
  }

  async payInvoice(admin: AuthUser, id: string, dto: PayInvoiceDto) {
    const invoice = await this.prisma.saasInvoice.findUnique({ where: { id } });
    if (!invoice) throw new NotFoundException('Không tìm thấy hoá đơn');
    if (invoice.status !== 'ISSUED') throw new BadRequestException('Hoá đơn không ở trạng thái chờ thanh toán');
    const updated = await this.prisma.saasInvoice.update({
      where: { id },
      data: { status: 'PAID', paidAt: new Date(), method: dto.method, note: dto.note },
    });
    await this.audit.append({
      tenantId: invoice.tenantId,
      actorId: admin.sub,
      action: 'SAAS_INVOICE_PAID',
      entityType: 'SaasInvoice',
      entityId: id,
      afterJson: { invoiceNo: invoice.invoiceNo, amount: Number(invoice.amount), method: dto.method },
    });
    return updated;
  }

  async voidInvoice(admin: AuthUser, id: string, note: string) {
    const invoice = await this.prisma.saasInvoice.findUnique({ where: { id } });
    if (!invoice) throw new NotFoundException('Không tìm thấy hoá đơn');
    if (invoice.status !== 'ISSUED') throw new BadRequestException('Chỉ huỷ được hoá đơn chưa thanh toán');
    const updated = await this.prisma.saasInvoice.update({ where: { id }, data: { status: 'VOID', note } });
    await this.audit.append({
      tenantId: invoice.tenantId,
      actorId: admin.sub,
      action: 'SAAS_INVOICE_VOID',
      entityType: 'SaasInvoice',
      entityId: id,
      afterJson: { invoiceNo: invoice.invoiceNo, note },
    });
    return updated;
  }

  async adminEmail(admin: AuthUser) {
    const emp = await this.prisma.employee.findUnique({ where: { id: admin.sub } });
    return emp?.email ?? 'unknown';
  }
}
