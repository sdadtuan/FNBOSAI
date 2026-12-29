import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../core/audit/audit.service';
import { AuthUser } from '../../../common/types';
import { assertBranchAccess, scopedBranchIds } from '../../../common/branch-scope';
import {
  CreateCategoryDto,
  CreateMenuItemDto,
  CreateOptionDto,
  CreateOptionGroupDto,
  CreatePrinterDto,
  UpdateCategoryDto,
  UpdateMenuItemDto,
  UpdateOptionDto,
  UpdateOptionGroupDto,
  UpdatePrinterDto,
  UpsertBranchItemPriceDto,
} from './dto';

@Injectable()
export class MenuService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async ensureCategory(tenantId: string, id: string) {
    const row = await this.prisma.category.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Không tìm thấy nhóm món');
    return row;
  }

  private async ensureItem(tenantId: string, id: string) {
    const row = await this.prisma.menuItem.findFirst({
      where: { id, tenantId },
      include: { variants: true, optionGroups: true },
    });
    if (!row) throw new NotFoundException('Không tìm thấy món');
    return row;
  }

  listCategories(tenantId: string) {
    return this.prisma.category.findMany({
      where: { tenantId },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async createCategory(user: AuthUser, dto: CreateCategoryDto) {
    if (dto.parentId) await this.ensureCategory(user.tenantId, dto.parentId);
    const row = await this.prisma.category.create({
      data: {
        tenantId: user.tenantId,
        name: dto.name,
        parentId: dto.parentId,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'CATEGORY_CREATE',
      entityType: 'Category',
      entityId: row.id,
      afterJson: row,
    });
    return row;
  }

  async updateCategory(user: AuthUser, id: string, dto: UpdateCategoryDto) {
    const before = await this.ensureCategory(user.tenantId, id);
    if (dto.parentId) {
      if (dto.parentId === id) throw new BadRequestException('Nhóm món không thể là cha của chính nó');
      await this.ensureCategory(user.tenantId, dto.parentId);
    }
    const row = await this.prisma.category.update({ where: { id }, data: dto });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'CATEGORY_UPDATE',
      entityType: 'Category',
      entityId: id,
      beforeJson: before,
      afterJson: row,
    });
    return row;
  }

  async removeCategory(user: AuthUser, id: string) {
    const before = await this.ensureCategory(user.tenantId, id);
    const row = await this.prisma.category.update({
      where: { id },
      data: { isActive: false },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'CATEGORY_DEACTIVATE',
      entityType: 'Category',
      entityId: id,
      beforeJson: before,
      afterJson: row,
    });
    return row;
  }

  listItems(tenantId: string) {
    return this.prisma.menuItem.findMany({
      where: { tenantId },
      include: {
        category: true,
        variants: { orderBy: { sortOrder: 'asc' } },
        optionGroups: { include: { optionGroup: { include: { options: true } } } },
        branchItemPrices: true,
      },
      orderBy: { name: 'asc' },
    });
  }

  async getItem(tenantId: string, id: string) {
    const item = await this.prisma.menuItem.findFirst({
      where: { id, tenantId },
      include: {
        category: true,
        variants: { orderBy: { sortOrder: 'asc' } },
        optionGroups: { include: { optionGroup: { include: { options: true } } } },
        branchItemPrices: true,
      },
    });
    if (!item) throw new NotFoundException('Không tìm thấy món');
    return item;
  }

  async createItem(user: AuthUser, dto: CreateMenuItemDto) {
    await this.ensureCategory(user.tenantId, dto.categoryId);
    if (dto.optionGroupIds?.length) {
      const groups = await this.prisma.optionGroup.findMany({
        where: { tenantId: user.tenantId, id: { in: dto.optionGroupIds } },
      });
      if (groups.length !== dto.optionGroupIds.length) {
        throw new BadRequestException('Nhóm tuỳ chọn không thuộc tenant');
      }
    }
    const item = await this.prisma.menuItem.create({
      data: {
        tenantId: user.tenantId,
        categoryId: dto.categoryId,
        sku: dto.sku,
        name: dto.name,
        basePrice: dto.basePrice,
        imageUrl: dto.imageUrl,
        trackStock: dto.trackStock ?? true,
        variants: {
          create: dto.variants.map((v, i) => ({
            tenantId: user.tenantId,
            name: v.name,
            price: v.price,
            isDefault: v.isDefault ?? v.name === 'M',
            sortOrder: v.sortOrder ?? i,
          })),
        },
        optionGroups: dto.optionGroupIds
          ? {
              create: dto.optionGroupIds.map((optionGroupId, i) => ({
                tenantId: user.tenantId,
                optionGroupId,
                sortOrder: i,
              })),
            }
          : undefined,
      },
      include: { variants: true, optionGroups: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'MENU_ITEM_CREATE',
      entityType: 'MenuItem',
      entityId: item.id,
      afterJson: { sku: item.sku, name: item.name },
    });
    return this.getItem(user.tenantId, item.id);
  }

  async updateItem(user: AuthUser, id: string, dto: UpdateMenuItemDto) {
    const before = await this.ensureItem(user.tenantId, id);
    if (dto.categoryId) await this.ensureCategory(user.tenantId, dto.categoryId);
    if (dto.stationId) {
      const station = await this.prisma.kitchenStation.findFirst({
        where: { id: dto.stationId, tenantId: user.tenantId, isActive: true },
      });
      if (!station) throw new BadRequestException('Trạm bếp không hợp lệ');
    }
    await this.prisma.menuItem.update({
      where: { id },
      data: {
        categoryId: dto.categoryId,
        name: dto.name,
        basePrice: dto.basePrice,
        imageUrl: dto.imageUrl,
        isActive: dto.isActive,
        trackStock: dto.trackStock,
        stationId: dto.stationId === undefined ? undefined : dto.stationId,
        slaMinutes: dto.slaMinutes === undefined ? undefined : dto.slaMinutes,
      },
    });
    if (dto.variants) {
      for (const [i, v] of dto.variants.entries()) {
        await this.prisma.itemVariant.upsert({
          where: {
            tenantId_menuItemId_name: {
              tenantId: user.tenantId,
              menuItemId: id,
              name: v.name,
            },
          },
          update: {
            price: v.price,
            isDefault: v.isDefault ?? false,
            sortOrder: v.sortOrder ?? i,
          },
          create: {
            tenantId: user.tenantId,
            menuItemId: id,
            name: v.name,
            price: v.price,
            isDefault: v.isDefault ?? false,
            sortOrder: v.sortOrder ?? i,
          },
        });
      }
    }
    if (dto.optionGroupIds) {
      const groups = await this.prisma.optionGroup.findMany({
        where: { tenantId: user.tenantId, id: { in: dto.optionGroupIds } },
      });
      if (groups.length !== dto.optionGroupIds.length) {
        throw new BadRequestException('Nhóm tuỳ chọn không thuộc tenant');
      }
      await this.prisma.menuItemOptionGroup.deleteMany({
        where: { tenantId: user.tenantId, menuItemId: id },
      });
      await this.prisma.menuItemOptionGroup.createMany({
        data: dto.optionGroupIds.map((optionGroupId, i) => ({
          tenantId: user.tenantId,
          menuItemId: id,
          optionGroupId,
          sortOrder: i,
        })),
      });
    }
    const after = await this.getItem(user.tenantId, id);
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'MENU_ITEM_UPDATE',
      entityType: 'MenuItem',
      entityId: id,
      beforeJson: { name: before.name, basePrice: before.basePrice },
      afterJson: { name: after.name, basePrice: after.basePrice },
    });
    return after;
  }

  async removeItem(user: AuthUser, id: string) {
    await this.ensureItem(user.tenantId, id);
    const row = await this.prisma.menuItem.update({
      where: { id },
      data: { isActive: false },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'MENU_ITEM_DEACTIVATE',
      entityType: 'MenuItem',
      entityId: id,
    });
    return row;
  }

  listOptionGroups(tenantId: string) {
    return this.prisma.optionGroup.findMany({
      where: { tenantId },
      include: { options: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { name: 'asc' },
    });
  }

  async createOptionGroup(user: AuthUser, dto: CreateOptionGroupDto) {
    if (dto.minSelect > dto.maxSelect) {
      throw new BadRequestException('minSelect phải nhỏ hơn hoặc bằng maxSelect');
    }
    const row = await this.prisma.optionGroup.create({
      data: { tenantId: user.tenantId, ...dto },
      include: { options: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'OPTION_GROUP_CREATE',
      entityType: 'OptionGroup',
      entityId: row.id,
      afterJson: row,
    });
    return row;
  }

  async updateOptionGroup(user: AuthUser, id: string, dto: UpdateOptionGroupDto) {
    const before = await this.prisma.optionGroup.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!before) throw new NotFoundException('Không tìm thấy nhóm tuỳ chọn');
    const minSelect = dto.minSelect ?? before.minSelect;
    const maxSelect = dto.maxSelect ?? before.maxSelect;
    if (minSelect > maxSelect) {
      throw new BadRequestException('minSelect phải nhỏ hơn hoặc bằng maxSelect');
    }
    const row = await this.prisma.optionGroup.update({
      where: { id },
      data: dto,
      include: { options: true },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'OPTION_GROUP_UPDATE',
      entityType: 'OptionGroup',
      entityId: id,
      beforeJson: before,
      afterJson: row,
    });
    return row;
  }

  async removeOptionGroup(user: AuthUser, id: string) {
    const before = await this.prisma.optionGroup.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!before) throw new NotFoundException('Không tìm thấy nhóm tuỳ chọn');
    await this.prisma.option.updateMany({
      where: { tenantId: user.tenantId, optionGroupId: id },
      data: { isActive: false },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'OPTION_GROUP_DELETE',
      entityType: 'OptionGroup',
      entityId: id,
      beforeJson: before,
    });
    await this.prisma.menuItemOptionGroup.deleteMany({
      where: { tenantId: user.tenantId, optionGroupId: id },
    });
    await this.prisma.option.deleteMany({
      where: { tenantId: user.tenantId, optionGroupId: id },
    });
    await this.prisma.optionGroup.delete({ where: { id } });
    return { ok: true };
  }

  async createOption(user: AuthUser, groupId: string, dto: CreateOptionDto) {
    const group = await this.prisma.optionGroup.findFirst({
      where: { id: groupId, tenantId: user.tenantId },
    });
    if (!group) throw new NotFoundException('Không tìm thấy nhóm tuỳ chọn');
    const row = await this.prisma.option.create({
      data: {
        tenantId: user.tenantId,
        optionGroupId: groupId,
        name: dto.name,
        priceDelta: dto.priceDelta,
        isDefault: dto.isDefault ?? false,
      },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'OPTION_CREATE',
      entityType: 'Option',
      entityId: row.id,
      afterJson: row,
    });
    return row;
  }

  async updateOption(user: AuthUser, id: string, dto: UpdateOptionDto) {
    const before = await this.prisma.option.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!before) throw new NotFoundException('Không tìm thấy tuỳ chọn');
    const row = await this.prisma.option.update({ where: { id }, data: dto });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'OPTION_UPDATE',
      entityType: 'Option',
      entityId: id,
      beforeJson: before,
      afterJson: row,
    });
    return row;
  }

  async removeOption(user: AuthUser, id: string) {
    const before = await this.prisma.option.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!before) throw new NotFoundException('Không tìm thấy tuỳ chọn');
    const row = await this.prisma.option.update({
      where: { id },
      data: { isActive: false },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      actorId: user.sub,
      action: 'OPTION_DEACTIVATE',
      entityType: 'Option',
      entityId: id,
    });
    return row;
  }

  listBranchPrices(user: AuthUser, branchId?: string) {
    const ids = scopedBranchIds(user);
    return this.prisma.branchItemPrice.findMany({
      where: {
        tenantId: user.tenantId,
        ...(branchId ? { branchId } : {}),
        ...(ids ? { branchId: { in: ids } } : {}),
      },
      include: { menuItem: true, variant: true, branch: true },
    });
  }

  async upsertBranchPrice(user: AuthUser, dto: UpsertBranchItemPriceDto) {
    assertBranchAccess(user, dto.branchId);
    const branch = await this.prisma.branch.findFirst({
      where: { id: dto.branchId, tenantId: user.tenantId },
    });
    if (!branch) throw new NotFoundException('Không tìm thấy chi nhánh');
    await this.ensureItem(user.tenantId, dto.menuItemId);
    if (dto.variantId) {
      const variant = await this.prisma.itemVariant.findFirst({
        where: { id: dto.variantId, tenantId: user.tenantId, menuItemId: dto.menuItemId },
      });
      if (!variant) throw new NotFoundException('Không tìm thấy size');
    }
    const existing = await this.prisma.branchItemPrice.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId: dto.branchId,
        menuItemId: dto.menuItemId,
        variantId: dto.variantId ?? null,
      },
    });
    const row = existing
      ? await this.prisma.branchItemPrice.update({
          where: { id: existing.id },
          data: { price: dto.price ?? null, isAvailable: dto.isAvailable },
        })
      : await this.prisma.branchItemPrice.create({
          data: {
            tenantId: user.tenantId,
            branchId: dto.branchId,
            menuItemId: dto.menuItemId,
            variantId: dto.variantId ?? null,
            price: dto.price ?? null,
            isAvailable: dto.isAvailable,
          },
        });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: dto.branchId,
      actorId: user.sub,
      action: 'BRANCH_ITEM_PRICE_UPSERT',
      entityType: 'BranchItemPrice',
      entityId: row.id,
      afterJson: row,
    });
    return row;
  }

  async removeBranchPrice(user: AuthUser, id: string) {
    const row = await this.prisma.branchItemPrice.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!row) throw new NotFoundException('Không tìm thấy giá chi nhánh');
    assertBranchAccess(user, row.branchId);
    await this.prisma.branchItemPrice.delete({ where: { id } });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: row.branchId,
      actorId: user.sub,
      action: 'BRANCH_ITEM_PRICE_DELETE',
      entityType: 'BranchItemPrice',
      entityId: id,
      beforeJson: row,
    });
    return { ok: true };
  }

  listPrinters(user: AuthUser) {
    const ids = scopedBranchIds(user);
    return this.prisma.printer.findMany({
      where: {
        tenantId: user.tenantId,
        ...(ids ? { branchId: { in: ids } } : {}),
      },
      include: { branch: true },
      orderBy: { name: 'asc' },
    });
  }

  async createPrinter(user: AuthUser, dto: CreatePrinterDto) {
    assertBranchAccess(user, dto.branchId);
    const branch = await this.prisma.branch.findFirst({
      where: { id: dto.branchId, tenantId: user.tenantId },
    });
    if (!branch) throw new NotFoundException('Không tìm thấy chi nhánh');
    const row = await this.prisma.printer.create({
      data: { tenantId: user.tenantId, ...dto },
    });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: dto.branchId,
      actorId: user.sub,
      action: 'PRINTER_CREATE',
      entityType: 'Printer',
      entityId: row.id,
      afterJson: row,
    });
    return row;
  }

  async updatePrinter(user: AuthUser, id: string, dto: UpdatePrinterDto) {
    const before = await this.prisma.printer.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!before) throw new NotFoundException('Không tìm thấy máy in');
    assertBranchAccess(user, before.branchId);
    const row = await this.prisma.printer.update({ where: { id }, data: dto });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: row.branchId,
      actorId: user.sub,
      action: 'PRINTER_UPDATE',
      entityType: 'Printer',
      entityId: id,
      beforeJson: before,
      afterJson: row,
    });
    return row;
  }

  async removePrinter(user: AuthUser, id: string) {
    const before = await this.prisma.printer.findFirst({
      where: { id, tenantId: user.tenantId },
    });
    if (!before) throw new NotFoundException('Không tìm thấy máy in');
    assertBranchAccess(user, before.branchId);
    await this.prisma.printer.delete({ where: { id } });
    await this.audit.append({
      tenantId: user.tenantId,
      branchId: before.branchId,
      actorId: user.sub,
      action: 'PRINTER_DELETE',
      entityType: 'Printer',
      entityId: id,
      beforeJson: before,
    });
    return { ok: true };
  }

  async posMenu(user: AuthUser, branchId: string) {
    assertBranchAccess(user, branchId);
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId: user.tenantId, status: 'ACTIVE' },
    });
    if (!branch) throw new NotFoundException('Không tìm thấy chi nhánh');

    const [categories, items, overrides] = await Promise.all([
      this.prisma.category.findMany({
        where: { tenantId: user.tenantId, isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.menuItem.findMany({
        where: { tenantId: user.tenantId, isActive: true },
        include: {
          variants: { orderBy: { sortOrder: 'asc' } },
          optionGroups: {
            orderBy: { sortOrder: 'asc' },
            include: {
              optionGroup: {
                include: { options: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } } },
              },
            },
          },
        },
      }),
      this.prisma.branchItemPrice.findMany({
        where: { tenantId: user.tenantId, branchId },
      }),
    ]);

    const itemLevel = overrides.filter((o) => !o.variantId);
    const variantLevel = overrides.filter((o) => o.variantId);

    const mappedItems = items.map((item) => {
      const itemOverride = itemLevel.find((o) => o.menuItemId === item.id);
      const variants = item.variants.map((variant) => {
        const vOverride = variantLevel.find(
          (o) => o.menuItemId === item.id && o.variantId === variant.id,
        );
        const price = vOverride?.price ?? itemOverride?.price ?? variant.price;
        const isAvailable =
          (itemOverride ? itemOverride.isAvailable : true) &&
          (vOverride ? vOverride.isAvailable : true);
        return {
          id: variant.id,
          name: variant.name,
          price,
          isDefault: variant.isDefault,
          isAvailable,
        };
      });
      const isAvailable = variants.some((v) => v.isAvailable);
      return {
        id: item.id,
        sku: item.sku,
        name: item.name,
        categoryId: item.categoryId,
        imageUrl: item.imageUrl,
        isAvailable,
        variants,
        optionGroups: item.optionGroups.map((link) => ({
          id: link.optionGroup.id,
          name: link.optionGroup.name,
          selectionType: link.optionGroup.selectionType,
          minSelect: link.optionGroup.minSelect,
          maxSelect: link.optionGroup.maxSelect,
          isRequired: link.optionGroup.isRequired,
          options: link.optionGroup.options.map((opt) => ({
            id: opt.id,
            name: opt.name,
            priceDelta: opt.priceDelta,
            isDefault: opt.isDefault,
          })),
        })),
      };
    });

    const setting = await this.prisma.branchSetting.findFirst({
      where: { tenantId: user.tenantId, branchId },
    });
    return {
      branch: { id: branch.id, code: branch.code, name: branch.name },
      posServiceMode: setting?.posServiceMode ?? 'PREPAID',
      pricing: {
        vatPercent: setting?.vatPercent ?? 8,
        roundingUnit: setting?.roundingUnit ?? 1000,
      },
      categories: categories.map((cat) => ({
        id: cat.id,
        name: cat.name,
        parentId: cat.parentId,
        sortOrder: cat.sortOrder,
        items: mappedItems.filter((i) => i.categoryId === cat.id),
      })),
    };
  }
}
