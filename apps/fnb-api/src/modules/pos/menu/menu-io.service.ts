import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { AuthUser } from '../../../common/types';
import { toCsv, toExcelXml } from '../../../common/export-safe';
import { MENU_CSV_HEADERS, MenuImportRow, validateMenuCsv } from './menu-io';

@Injectable()
export class MenuIoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async export(user: AuthUser, format: string) {
    const items = await this.prisma.menuItem.findMany({
      where: { tenantId: user.tenantId },
      include: {
        category: true,
        variants: { orderBy: { sortOrder: 'asc' } },
        optionGroups: { include: { optionGroup: true }, orderBy: { sortOrder: 'asc' } },
      },
      orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
    });
    const rows: unknown[][] = [];
    for (const item of items) {
      const groups = item.optionGroups.map((g) => g.optionGroup.name).join('|');
      const variants = item.variants.length ? item.variants : [{ name: 'M', price: item.basePrice, isDefault: true }];
      for (const v of variants) {
        rows.push([item.category.name, item.sku, item.name, v.name, v.price, v.isDefault ? 1 : 0, groups, item.isActive ? 1 : 0]);
      }
    }
    const headers = [...MENU_CSV_HEADERS];
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'xlsx' || format === 'excel') {
      return { body: toExcelXml('menu', headers, rows), mime: 'application/vnd.ms-excel', filename: `menu-${stamp}.xls` };
    }
    return { body: toCsv(headers, rows), mime: 'text/csv; charset=utf-8', filename: `menu-${stamp}.csv` };
  }

  private async analyse(tenantId: string, csv: string) {
    const groups = await this.prisma.optionGroup.findMany({ where: { tenantId }, select: { id: true, name: true } });
    const groupByName = new Map(groups.map((g) => [g.name, g.id]));
    const { rows, errors } = validateMenuCsv(csv, new Set(groupByName.keys()));
    const existing = await this.prisma.menuItem.findMany({
      where: { tenantId, sku: { in: [...new Set(rows.map((r) => r.sku))] } },
      include: { variants: true },
    });
    const bySku = new Map(existing.map((i) => [i.sku, i]));
    const categories = await this.prisma.category.findMany({ where: { tenantId }, select: { id: true, name: true } });
    const categoryByName = new Map(categories.map((c) => [c.name, c.id]));
    const grouped = new Map<string, MenuImportRow[]>();
    for (const r of rows) grouped.set(r.sku, [...(grouped.get(r.sku) ?? []), r]);
    const items = [...grouped.entries()].map(([sku, list]) => {
      const current = bySku.get(sku);
      return {
        sku,
        name: list[0].name,
        category: list[0].category,
        newCategory: !categoryByName.has(list[0].category),
        action: current ? ('UPDATE' as const) : ('CREATE' as const),
        isActive: list[0].isActive,
        optionGroups: list[0].optionGroups,
        variants: list.map((r) => ({
          size: r.size,
          price: r.price,
          isDefault: r.isDefault,
          action: current?.variants.some((v) => v.name === r.size) ? ('UPDATE' as const) : ('CREATE' as const),
        })),
      };
    });
    return { rows, errors, items, groupByName, categoryByName, bySku };
  }

  async preview(user: AuthUser, csv: string) {
    const { rows, errors, items } = await this.analyse(user.tenantId, csv);
    return {
      totalRows: rows.length,
      create: items.filter((i) => i.action === 'CREATE').length,
      update: items.filter((i) => i.action === 'UPDATE').length,
      canCommit: errors.length === 0 && rows.length > 0,
      errors,
      items,
    };
  }

  /** All-or-nothing: any row error blocks the whole import. Variants missing from the file are kept. */
  async commit(user: AuthUser, csv: string) {
    const a = await this.analyse(user.tenantId, csv);
    if (a.errors.length || !a.rows.length) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'MENU_IMPORT_INVALID',
        message: `File có ${a.errors.length} lỗi, chưa nhập dòng nào`,
        errors: a.errors,
      });
    }
    const tenantId = user.tenantId;
    const summary = await this.prisma.$transaction(
      async (tx) => {
        let created = 0;
        let updated = 0;
        const categoryIds = new Map(a.categoryByName);
        for (const item of a.items) {
          let categoryId = categoryIds.get(item.category);
          if (!categoryId) {
            const cat = await tx.category.create({ data: { tenantId, name: item.category } });
            categoryId = cat.id;
            categoryIds.set(item.category, cat.id);
          }
          const defaultVariant = item.variants.find((v) => v.isDefault) ?? item.variants.find((v) => v.size === 'M') ?? item.variants[0];
          const current = a.bySku.get(item.sku);
          const menuItem = current
            ? await tx.menuItem.update({
                where: { id: current.id },
                data: { name: item.name, categoryId, basePrice: defaultVariant.price, isActive: item.isActive },
              })
            : await tx.menuItem.create({
                data: { tenantId, sku: item.sku, name: item.name, categoryId, basePrice: defaultVariant.price, isActive: item.isActive },
              });
          if (current) updated++;
          else created++;
          if (item.variants.some((v) => v.isDefault)) {
            await tx.itemVariant.updateMany({ where: { tenantId, menuItemId: menuItem.id }, data: { isDefault: false } });
          }
          for (const [i, v] of item.variants.entries()) {
            await tx.itemVariant.upsert({
              where: { tenantId_menuItemId_name: { tenantId, menuItemId: menuItem.id, name: v.size } },
              update: { price: v.price, ...(v.isDefault ? { isDefault: true } : {}) },
              create: {
                tenantId,
                menuItemId: menuItem.id,
                name: v.size,
                price: v.price,
                isDefault: v === defaultVariant,
                sortOrder: i,
              },
            });
          }
          if (item.optionGroups.length) {
            await tx.menuItemOptionGroup.deleteMany({ where: { tenantId, menuItemId: menuItem.id } });
            await tx.menuItemOptionGroup.createMany({
              data: item.optionGroups.map((name, i) => ({
                tenantId,
                menuItemId: menuItem.id,
                optionGroupId: a.groupByName.get(name)!,
                sortOrder: i,
              })),
            });
          }
        }
        return { created, updated };
      },
      { timeout: 60_000 },
    );
    await this.audit.append({
      tenantId,
      actorId: user.sub,
      action: 'MENU_IMPORT',
      entityType: 'MenuItem',
      afterJson: { ...summary, rows: a.rows.length },
    });
    return { ...summary, rows: a.rows.length };
  }
}
