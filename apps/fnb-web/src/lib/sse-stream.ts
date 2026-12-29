import { api, getToken } from './api';

export async function fetchStreamTicket(path: string, body: object) {
  return api<{ ticket: string; expiresAt: string }>(path, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** EventSource with short-lived ticket (no Bearer header). Auto-reconnect + snapshot reload. */
export function openTicketSse(opts: {
  ticketPath: string;
  ticketBody: object;
  streamPath: (ticket: string) => string;
  onMessage: (data: unknown) => void;
  onReconnect?: () => void;
}) {
  let es: EventSource | null = null;
  let closed = false;
  let ticketTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = async () => {
    if (closed || !getToken()) return;
    try {
      const { ticket } = await fetchStreamTicket(opts.ticketPath, opts.ticketBody);
      if (es) es.close();
      es = new EventSource(`${opts.streamPath(ticket)}`);
      es.onmessage = (ev) => {
        try {
          opts.onMessage(JSON.parse(ev.data));
        } catch {
          /* ignore */
        }
      };
      es.onerror = () => {
        es?.close();
        opts.onReconnect?.();
        window.setTimeout(() => connect(), 1500);
      };
      if (ticketTimer) clearTimeout(ticketTimer);
      ticketTimer = setTimeout(() => {
        es?.close();
        connect();
      }, 50_000);
    } catch {
      window.setTimeout(() => connect(), 3000);
    }
  };

  void connect();
  return () => {
    closed = true;
    if (ticketTimer) clearTimeout(ticketTimer);
    es?.close();
  };
}