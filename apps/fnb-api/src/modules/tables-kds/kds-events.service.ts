import { Injectable } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import { filter, map } from 'rxjs/operators';

export type KdsEvent =
  | { type: 'TICKET_UPDATED'; stationId: string; ticketId: string }
  | { type: 'LINE_UPDATED'; stationId: string; lineId: string }
  | { type: 'SNAPSHOT'; stationId: string };

@Injectable()
export class KdsEventsService {
  private readonly bus = new Subject<KdsEvent & { tenantId: string; branchId: string }>();

  emit(tenantId: string, branchId: string, event: KdsEvent) {
    this.bus.next({ ...event, tenantId, branchId });
  }

  stream(tenantId: string, branchId: string, stationId: string): Observable<MessageEvent> {
    return this.bus.pipe(
      filter((e) => e.tenantId === tenantId && e.branchId === branchId && e.stationId === stationId),
      map((e) => ({ data: JSON.stringify(e) }) as MessageEvent),
    );
  }
}