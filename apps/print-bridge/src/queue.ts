export type PrintJob = {
  id: string;
  jobType: string;
  payloadJson: Record<string, unknown>;
  printerId?: string | null;
};

export type PrintedDoc = {
  jobId: string;
  jobType: string;
  text: string;
  reprint: boolean;
  at: string;
};

const printed: PrintedDoc[] = [];
const queue: PrintJob[] = [];

export function renderJob(job: PrintJob): string {
  const payload = job.payloadJson || {};
  const reprint = Boolean(payload.reprint) || payload.mark === 'IN LẠI';
  const header = reprint ? '*** IN LẠI ***\n' : '';
  if (job.jobType === 'LABEL') {
    const toppings = Array.isArray(payload.toppings) ? payload.toppings.join(', ') : '';
    return `${header}TEM ${payload.seq}/${payload.total}\n${payload.itemName} ${payload.size || ''}\nĐường: ${payload.sugar || '-'}\nĐá: ${payload.ice || '-'}\nTopping: ${toppings || '-'}\n`;
  }
  if (job.jobType === 'BAR') {
    const lines = Array.isArray(payload.lines) ? payload.lines : [];
    const body = lines
      .map((l: Record<string, unknown>) => {
        const tops = Array.isArray(l.toppings) ? l.toppings.join(', ') : '';
        return `${l.qty}x ${l.name} ${l.size || ''} | Đường ${l.sugar || '-'} | Đá ${l.ice || '-'} | ${tops}`;
      })
      .join('\n');
    return `${header}PHIẾU PHA CHẾ ${payload.orderNo}\n${body}\n`;
  }
  const lines = Array.isArray(payload.lines) ? payload.lines : [];
  const body = lines
    .map((l: Record<string, unknown>) => `${l.qty}x ${l.name} ${l.size || ''}  ${l.lineTotal}`)
    .join('\n');
  return `${header}HOÁ ĐƠN ${payload.orderNo}\n${body}\nTổng: ${payload.grandTotal}\n`;
}

export function enqueue(job: PrintJob) {
  queue.push(job);
}

export function drain(simulateFail = false): PrintedDoc[] {
  const done: PrintedDoc[] = [];
  while (queue.length) {
    const job = queue.shift()!;
    if (simulateFail) {
      throw new Error('Máy in giả lập lỗi');
    }
    const doc = {
      jobId: job.id,
      jobType: job.jobType,
      text: renderJob(job),
      reprint: Boolean(job.payloadJson?.reprint),
      at: new Date().toISOString(),
    };
    printed.push(doc);
    done.push(doc);
  }
  return done;
}

export function history() {
  return printed;
}
