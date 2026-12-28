export const MENU_CSV_HEADERS = [
  'category',
  'sku',
  'name',
  'size',
  'price',
  'isDefault',
  'optionGroups',
  'isActive',
] as const;

/** RFC-4180 style parser: quoted fields, escaped quotes, CRLF/LF, optional UTF-8 BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export type MenuImportRow = {
  row: number;
  category: string;
  sku: string;
  name: string;
  size: string;
  price: number;
  isDefault: boolean;
  optionGroups: string[];
  isActive: boolean;
};

export type MenuImportError = { row: number; field: string; message: string };

const parseBool = (v: string, fallback: boolean) => {
  const t = v.trim().toLowerCase();
  if (t === '') return fallback;
  if (['1', 'true', 'yes', 'x', 'có', 'co'].includes(t)) return true;
  if (['0', 'false', 'no', 'không', 'khong'].includes(t)) return false;
  return null;
};

/** Row-level validation shared by preview and commit (FN-0208). */
export function validateMenuCsv(text: string, knownGroups: Set<string>) {
  const errors: MenuImportError[] = [];
  const rows: MenuImportRow[] = [];
  const table = parseCsv(text);
  if (!table.length) return { rows, errors: [{ row: 1, field: '*', message: 'File trống' }] };
  const header = table[0].map((h) => h.trim());
  const missing = MENU_CSV_HEADERS.filter((h) => !header.includes(h) && h !== 'optionGroups' && h !== 'isActive');
  if (missing.length) {
    return { rows, errors: [{ row: 1, field: missing.join(','), message: `Thiếu cột: ${missing.join(', ')}` }] };
  }
  const col = (r: string[], name: string) => {
    const i = header.indexOf(name);
    return i >= 0 ? (r[i] ?? '').trim() : '';
  };
  if (table.length - 1 > 2000) {
    return { rows, errors: [{ row: 1, field: '*', message: 'Tối đa 2000 dòng mỗi lần nhập' }] };
  }
  for (let i = 1; i < table.length; i++) {
    const r = table[i];
    const rowNo = i + 1;
    const err = (field: string, message: string) => errors.push({ row: rowNo, field, message });
    const category = col(r, 'category');
    const sku = col(r, 'sku').toUpperCase();
    const name = col(r, 'name');
    const size = col(r, 'size') || 'M';
    const priceRaw = col(r, 'price').replace(/[.,\s]/g, '');
    if (!category) err('category', 'Thiếu nhóm món');
    if (!/^[A-Z0-9_-]{1,40}$/.test(sku)) err('sku', 'SKU chỉ gồm A-Z, 0-9, _ - (1-40 ký tự)');
    if (!name || name.length > 120) err('name', 'Tên món 1-120 ký tự');
    if (size.length > 20) err('size', 'Tên size tối đa 20 ký tự');
    const price = Number(priceRaw);
    if (!/^\d+$/.test(priceRaw) || !Number.isSafeInteger(price)) err('price', 'Giá phải là số nguyên ≥ 0');
    const isDefault = parseBool(col(r, 'isDefault'), false);
    if (isDefault === null) err('isDefault', 'Giá trị isDefault không hợp lệ (1/0)');
    const isActive = parseBool(col(r, 'isActive'), true);
    if (isActive === null) err('isActive', 'Giá trị isActive không hợp lệ (1/0)');
    const optionGroups = col(r, 'optionGroups')
      .split('|')
      .map((g) => g.trim())
      .filter(Boolean);
    for (const g of optionGroups) {
      if (!knownGroups.has(g)) err('optionGroups', `Nhóm tuỳ chọn "${g}" chưa tồn tại`);
    }
    rows.push({
      row: rowNo,
      category,
      sku,
      name,
      size,
      price,
      isDefault: !!isDefault,
      optionGroups,
      isActive: isActive !== false,
    });
  }

  const bySku = new Map<string, MenuImportRow[]>();
  for (const r of rows) bySku.set(r.sku, [...(bySku.get(r.sku) ?? []), r]);
  for (const [sku, group] of bySku) {
    const first = group[0];
    for (const r of group.slice(1)) {
      if (r.name !== first.name || r.category !== first.category) {
        errors.push({ row: r.row, field: 'sku', message: `SKU ${sku} có tên/nhóm khác dòng ${first.row}` });
      }
    }
    const sizes = new Set<string>();
    for (const r of group) {
      if (sizes.has(r.size)) errors.push({ row: r.row, field: 'size', message: `SKU ${sku} trùng size ${r.size}` });
      sizes.add(r.size);
    }
    if (group.filter((r) => r.isDefault).length > 1) {
      errors.push({ row: group[0].row, field: 'isDefault', message: `SKU ${sku} có nhiều size mặc định` });
    }
  }
  errors.sort((a, b) => a.row - b.row);
  return { rows, errors };
}
