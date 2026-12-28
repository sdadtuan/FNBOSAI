/** BR-10: strip obvious PII before anything is sent to an external LLM or stored in usage logs. */
export function maskPii(text: string): string {
  return text
    .replace(/(\+?84|0)(3|5|7|8|9)\d{8}/g, '[SĐT]')
    .replace(/\b0\d{9,11}\b/g, '[SĐT]')
    .replace(/\b\d{9,12}\b/g, (m) => (m.length >= 9 ? '[SĐT]' : m))
    .replace(/\b\d{9,12}\s*\d{3}\b/g, '[CCCD]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]');
}