/** Business-date range hints from Vietnamese user text (Asia/Ho_Chi_Minh). */
export function resolveRangeFromMessage(message: string): { from: string; to: string } {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  const m = message
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/thang nay|thang nay|trong thang/.test(m)) {
    return { from: `${today.slice(0, 7)}-01`, to: today };
  }
  if (/tuan nay|trong tuan/.test(m)) {
    const d = new Date();
    const day = d.getUTCDay();
    const monday = new Date(d);
    monday.setUTCDate(d.getUTCDate() - ((day + 6) % 7));
    const monStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(monday);
    return { from: monStr, to: today };
  }
  return { from: today, to: today };
}