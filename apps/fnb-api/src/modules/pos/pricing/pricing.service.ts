import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { roundToUnit } from '../../../common/money';

export type LineInput = {
  menuItemId: string;
  variantId?: string;
  optionIds?: string[];
  qty: number;
  note?: string;
};

export type QuotedOption = {
  optionId: string;
  groupName: string;
  nameSnapshot: string;
  priceDelta: number;
};

export type QuotedLine = {
  menuItemId: string;
  variantId: string | null;
  itemName: string;
  variantName: string | null;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  note?: string;
  options: QuotedOption[];
};

@Injectable()
export class PricingService {
  constructor(private readonly prisma: PrismaService) {}

  async quoteLine(tenantId: string, branchId: string, input: LineInput): Promise<QuotedLine> {
    if (!input.qty || input.qty < 1) {
      throw new BadRequestException('Số lượng phải lớn hơn 0');
    }
    const item = await this.prisma.menuItem.findFirst({
      where: { id: input.menuItemId, tenantId, isActive: true },
      include: {
        variants: true,
        optionGroups: {
          include: { optionGroup: { include: { options: true } } },
        },
      },
    });
    if (!item) throw new NotFoundException('Không tìm thấy món');

    const variant = input.variantId
      ? item.variants.find((v) => v.id === input.variantId)
      : item.variants.find((v) => v.isDefault) ?? item.variants[0];
    if (input.variantId && !variant) {
      throw new BadRequestException('Size không thuộc món này');
    }

    const overrides = await this.prisma.branchItemPrice.findMany({
      where: { tenantId, branchId, menuItemId: item.id },
    });
    const itemOverride = overrides.find((o) => !o.variantId);
    const variantOverride = variant
      ? overrides.find((o) => o.variantId === variant.id)
      : undefined;
    const available =
      (itemOverride ? itemOverride.isAvailable : true) &&
      (variantOverride ? variantOverride.isAvailable : true);
    if (!available) {
      throw new BadRequestException(`Món ${item.name} đang tạm hết`);
    }

    const base = variantOverride?.price ?? itemOverride?.price ?? variant?.price ?? item.basePrice;
    const selectedIds = input.optionIds ?? [];
    const selected = [];
    for (const optionId of selectedIds) {
      let found = false;
      for (const link of item.optionGroups) {
        const opt = link.optionGroup.options.find((o) => o.id === optionId && o.isActive);
        if (opt) {
          selected.push({ group: link.optionGroup, option: opt });
          found = true;
          break;
        }
      }
      if (!found) throw new BadRequestException('Tuỳ chọn không thuộc món hoặc tenant');
    }

    for (const link of item.optionGroups) {
      const group = link.optionGroup;
      const count = selected.filter((s) => s.group.id === group.id).length;
      if (group.isRequired && count < Math.max(group.minSelect, 1)) {
        throw new BadRequestException(`Nhóm ${group.name} là bắt buộc`);
      }
      if (count < group.minSelect) {
        throw new BadRequestException(`Nhóm ${group.name} cần chọn tối thiểu ${group.minSelect}`);
      }
      if (count > group.maxSelect) {
        throw new BadRequestException(`Nhóm ${group.name} chỉ được chọn tối đa ${group.maxSelect}`);
      }
    }

    const optionDelta = selected.reduce((sum, s) => sum + s.option.priceDelta, 0);
    const unitPrice = base + optionDelta;
    return {
      menuItemId: item.id,
      variantId: variant?.id ?? null,
      itemName: item.name,
      variantName: variant?.name ?? null,
      qty: input.qty,
      unitPrice,
      lineTotal: unitPrice * input.qty,
      note: input.note,
      options: selected.map((s) => ({
        optionId: s.option.id,
        groupName: s.group.name,
        nameSnapshot: s.option.name,
        priceDelta: s.option.priceDelta,
      })),
    };
  }

  async totals(
    tenantId: string,
    branchId: string,
    subtotal: number,
    discountTotal: number,
  ) {
    const settings = await this.prisma.branchSetting.findFirst({
      where: { tenantId, branchId },
    });
    const vatPercent = settings?.vatPercent ?? 8;
    const roundingUnit = settings?.roundingUnit ?? 1000;
    const afterDiscount = Math.max(0, subtotal - discountTotal);
    const taxTotal = Math.round((afterDiscount * vatPercent) / 100);
    const grandTotal = roundToUnit(afterDiscount + taxTotal, roundingUnit);
    return { subtotal, discountTotal, taxTotal, grandTotal, vatPercent, roundingUnit };
  }
}
