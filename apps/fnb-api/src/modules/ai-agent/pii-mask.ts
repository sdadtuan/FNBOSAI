/** BR-10: strip obvious PII before anything is sent to an external LLM or stored in usage logs. */
export function maskPii(text: string): string {
  let s = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]');

  s = s.replace(/(?:\+84|84)[\s.-]?[35789][\s.-]?\d{3}[\s.-]?\d{3}[\s.-]?\d{3}/g, '[SĐT]');
  s = s.replace(/\b0[35789]\d{8}\b/g, '[SĐT]');

  s = s.replace(
    /(?:cccd|cmt|cmnd|can cuoc|căn cước|số giấy tờ|so giay to)[\s:]*\d{12}/gi,
    '[CCCD]',
  );
  s = s.replace(/\b\d{12}\b/g, (m, offset: number) => {
    const before = s.slice(Math.max(0, offset - 20), offset).toLowerCase();
    if (/cccd|cmt|cmnd|can cuoc|giay to|giấy tờ/.test(before)) return '[CCCD]';
    return m;
  });

  return s;
}