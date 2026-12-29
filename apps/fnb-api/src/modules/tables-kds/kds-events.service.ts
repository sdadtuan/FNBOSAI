import { Injectable } from '@nestjs/common';
import { Observable, Subject, merge, interval } from 'rxjs';
import { filter, map, startWith } from 'rxjs/operators';

export type KdsEvent =
  | { type: 'TICKET_UPDATED'; stationId: string; ticketId: string }
  | { type: 'LINE_UPDATED'; stationId: string; lineId: string }
  | { type: 'SNAPSHOT'; stationId: string }
  | { type: 'HEARTBEAT'; ts: number };

export type PosStreamEvent =
  | { type: 'LINE_READY'; orderId: string; lineId: string; itemName: string; tableId: string | null }
  | { type: 'ITEM_SOLD_OUT'; menuItemId: string; itemName: string; cleared: boolean }
  | { type: 'HEARTBEAT'; ts: number };

type BusEvent =
  | (KdsEvent & { tenantId: string; branchId: string; channel: 'KDS' })
  | (PosStreamEvent & { tenantId: string; branchId: string; channel: 'POS' });

@Injectable()
export class KdsEventsService {
  private readonly heartbeatMs = Number(process.env.KDS_HEARTBEAT_MS) || 17_000;
  private readonly subjects = new Map<string, Subject<BusEvent>>();

  private key(tenantId: string, branchId: string, channel: 'KDS' | 'POS') {
    return `${tenantId}:${branchId}:${channel}`;
  }

  private bus(tenantId: string, branchId: string, channel: 'KDS' | 'POS') {
    const k = this.key(tenantId, branchId, channel);
    let subj = this.subjects.get(k);
    if (!subj) {
      subj = new Subject<BusEvent>();
      this.subjects.set(k, subj);
    }
    return subj;
  }

  emitKds(tenantId: string, branchId: string, event: KdsEvent) {
    this.bus(tenantId, branchId, 'KDS').next({ ...event, tenantId, branchId, channel: 'KDS' });
  }

  emitPos(tenantId: string, branchId: string, event: PosStreamEvent) {
    this.bus(tenantId, branchId, 'POS').next({ ...event, tenantId, branchId, channel: 'POS' });
  }

  streamKds(tenantId: string, branchId: string, stationId: string): Observable<MessageEvent> {
    const events$ = this.bus(tenantId, branchId, 'KDS').pipe(
      filter(
        (e) =>
          e.channel === 'KDS' &&
          e.tenantId === tenantId &&
          e.branchId === branchId &&
          'stationId' in e &&
          e.stationId === stationId,
      ),
      map((e) => ({ data: JSON.stringify(e) }) as MessageEvent),
    );
    const heartbeat$ = interval(this.heartbeatMs).pipe(
      map(() => ({ data: JSON.stringify({ type: 'HEARTBEAT', ts: Date.now() }) }) as MessageEvent),
    );
    return merge(events$, heartbeat$).pipe(
      startWith({ data: JSON.stringify({ type: 'SNAPSHOT', stationId }) } as MessageEvent),
    );
  }

  streamPos(tenantId: string, branchId: string): Observable<MessageEvent> {
    const events$ = this.bus(tenantId, branchId, 'POS').pipe(
      filter((e) => e.channel === 'POS' && e.tenantId === tenantId && e.branchId === branchId),
      map((e) => ({ data: JSON.stringify(e) }) as MessageEvent),
    );
    const heartbeat$ = interval(this.heartbeatMs).pipe(
      map(() => ({ data: JSON.stringify({ type: 'HEARTBEAT', ts: Date.now() }) }) as MessageEvent),
    );
    return merge(events$, heartbeat$);
  }
}