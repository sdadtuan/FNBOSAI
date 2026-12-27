import http from 'http';
import { drain, enqueue, history, PrintJob } from './queue';

const PORT = Number(process.env.PRINT_BRIDGE_PORT || 4110);
const TOKEN = process.env.PRINT_BRIDGE_TOKEN ?? '';
if (!TOKEN) {
  throw new Error('PRINT_BRIDGE_TOKEN is required');
}
const API = process.env.PRINT_API_URL || 'http://localhost:4100';
const SIMULATOR = process.env.PRINT_SIMULATOR !== '0';

function unauthorized(res: http.ServerResponse) {
  res.writeHead(401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ message: 'Nguồn in không được xác thực' }));
}

async function pullAndPrint() {
  if (!SIMULATOR) return;
  try {
    const res = await fetch(`${API}/api/print-bridge/jobs`, {
      headers: { 'X-Print-Token': TOKEN },
    });
    if (!res.ok) return;
    const jobs = (await res.json()) as PrintJob[];
    for (const job of jobs) {
      enqueue(job);
      try {
        drain(false);
        await fetch(`${API}/api/print-bridge/jobs/${job.id}/ack`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Print-Token': TOKEN },
          body: JSON.stringify({ ok: true }),
        });
      } catch (err) {
        await fetch(`${API}/api/print-bridge/jobs/${job.id}/ack`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Print-Token': TOKEN },
          body: JSON.stringify({
            ok: false,
            error: err instanceof Error ? err.message : 'In lỗi',
          }),
        });
      }
    }
  } catch {
    // API có thể chưa sẵn sàng khi chạy local.
  }
}

export function startSimulatorServer() {
  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    if (url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, simulator: SIMULATOR, printed: history().length }));
      return;
    }
    const token = req.headers['x-print-token'];
    if (token !== TOKEN) return unauthorized(res);
    if (req.method === 'GET' && url === '/jobs') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(history()));
      return;
    }
    if (req.method === 'POST' && url === '/print') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          const job = JSON.parse(body) as PrintJob;
          enqueue(job);
          const docs = drain(process.env.PRINT_SIMULATOR_FAIL === '1');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, docs }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, message: err instanceof Error ? err.message : 'Lỗi in' }));
        }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  server.listen(PORT, '127.0.0.1');
  setInterval(pullAndPrint, 2000);
  return server;
}

if (require.main === module) {
  startSimulatorServer();
  // eslint-disable-next-line no-console
  console.log(`Print Bridge simulator đang chạy tại http://127.0.0.1:${PORT}`);
}
