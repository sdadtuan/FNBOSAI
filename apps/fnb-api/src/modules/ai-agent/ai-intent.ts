import { AiToolName } from './ai-access';

/** Deterministic tool routing for mock mode and grounded replies (no LLM hallucination). */
export function pickTools(message: string): AiToolName[] {
  const m = message
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const tools = new Set<AiToolName>();
  if (/doanh thu|ban duoc|revenue|hom nay|tuan nay|thang nay/.test(m)) tools.add('revenue');
  if (/top mon|ban chay|mon nao|ly nao/.test(m)) tools.add('top_items');
  if (/quy ca|lech quy|doi soat|tien mat ca|shift/.test(m)) tools.add('cash');
  if (/ton kho|nhap xuat|sap het|nguyen lieu/.test(m)) tools.add('inventory');
  if (/food cost|gia von|fc %/.test(m)) tools.add('food_cost');
  if (/p&l|lai lo|loi nhuan|lai rong/.test(m)) tools.add('pnl');
  if (/labor cost|luong|nhan su cost|labor/.test(m)) tools.add('labor_cost');
  if (/kpi|muc tieu|chi tieu/.test(m)) tools.add('kpi');
  if (/menu engineering|ngoi sao|bo sua|menu eng/.test(m)) tools.add('menu_engineering');
  if (!tools.size) tools.add('revenue');
  return [...tools];
}