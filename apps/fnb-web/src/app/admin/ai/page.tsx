'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AdminShell, useSaas } from '@/components/AdminShell';
import { api } from '@/lib/api';

type Tab = 'chat' | 'anomalies' | 'briefs' | 'drafts';
type Budget = {
  aiEnabled: boolean;
  platformKill: boolean;
  dailyCapUsd: number;
  monthlyCapUsd: number;
  usedTodayUsd: number;
  usedMonthUsd: number;
  dailyPct: number;
  monthlyPct: number;
  alertLevel: 'none' | '50' | '80' | '100';
  hardBlocked: boolean;
};
type ChatTurn = { role: 'user' | 'assistant'; text: string; sources?: { report: string; href: string; period: string }[] };
type Anomaly = {
  id: string;
  alertType: string;
  severity: string;
  explanation: string;
  status: string;
  branchId: string | null;
  metricValue: number;
  baselineValue: number;
};
type Brief = {
  id: string;
  periodType: string;
  periodStart: string;
  contentMd: string;
  headline?: string;
  summaryText?: string;
  metricsJson?: unknown;
  createdAt: string;
};
type Draft = { id: string; draftType: string; status: string; reason: string; expiresAt: string };

export default function AiAdminPage() {
  const saas = useSaas();
  const readOnly = Boolean(saas?.readOnly);
  const [tab, setTab] = useState<Tab>('chat');
  const [budget, setBudget] = useState<Budget | null>(null);
  const [message, setMessage] = useState('');
  const [chat, setChat] = useState<ChatTurn[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [anomalies, setAnomalies] = useState<Anomaly[]>([]);
  const [briefs, setBriefs] = useState<Brief[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [error, setError] = useState('');

  const loadBudget = useCallback(async () => {
    try {
      setBudget(await api<Budget>('/ai-agent/budget'));
    } catch {
      setBudget(null);
    }
  }, []);

  const loadAnomalies = useCallback(async () => {
    setAnomalies(await api<Anomaly[]>('/ai-agent/anomalies'));
  }, []);

  const loadBriefs = useCallback(async () => {
    setBriefs(await api<Brief[]>('/ai-agent/briefs'));
  }, []);

  const loadDrafts = useCallback(async () => {
    setDrafts(await api<Draft[]>('/ai-agent/drafts?status=PENDING'));
  }, []);

  useEffect(() => {
    void loadBudget();
  }, [loadBudget]);

  useEffect(() => {
    setError('');
    if (tab === 'anomalies') void loadAnomalies().catch((e) => setError(e.message));
    if (tab === 'briefs') void loadBriefs().catch((e) => setError(e.message));
    if (tab === 'drafts') void loadDrafts().catch((e) => setError(e.message));
  }, [tab, loadAnomalies, loadBriefs, loadDrafts]);

  async function sendChat(e: FormEvent) {
    e.preventDefault();
    if (!message.trim() || busy) return;
    setBusy(true);
    setError('');
    const userText = message.trim();
    setMessage('');
    setChat((c) => [...c, { role: 'user', text: userText }]);
    try {
      const res = await api<{
        conversationId: string;
        answer: string;
        sources: { report: string; href: string; period: string }[];
        budget: Budget;
      }>('/ai-agent/chat', { method: 'POST', body: JSON.stringify({ message: userText, conversationId }) });
      setConversationId(res.conversationId);
      setBudget(res.budget);
      setChat((c) => [...c, { role: 'assistant', text: res.answer, sources: res.sources }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không gửi được tin nhắn');
    } finally {
      setBusy(false);
    }
  }

  async function scanAnomalies() {
    if (readOnly) return;
    setError('');
    try {
      await api('/ai-agent/anomalies/scan', { method: 'POST' });
      await loadAnomalies();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không quét được cảnh báo');
    }
  }

  async function resolveAnomaly(id: string, status: 'RESOLVED' | 'ACKNOWLEDGED') {
    if (readOnly) return;
    setError('');
    try {
      await api(`/ai-agent/anomalies/${id}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
      await loadAnomalies();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không cập nhật được cảnh báo');
    }
  }

  async function genBrief(periodType: 'DAILY' | 'WEEKLY') {
    if (readOnly) return;
    setError('');
    try {
      await api('/ai-agent/briefs/generate', { method: 'POST', body: JSON.stringify({ periodType }) });
      await loadBriefs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không tạo được bản tin');
    }
  }

  async function approveDraft(id: string) {
    if (readOnly) return;
    setError('');
    try {
      await api(`/ai-agent/drafts/${id}/approve`, { method: 'POST', body: JSON.stringify({ note: 'Duyệt trên web' }) });
      await loadDrafts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không duyệt được đề xuất');
    }
  }

  async function rejectDraft(id: string) {
    if (readOnly) return;
    setError('');
    try {
      await api(`/ai-agent/drafts/${id}/reject`, { method: 'POST', body: JSON.stringify({ note: 'Từ chối trên web' }) });
      await loadDrafts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không từ chối được đề xuất');
    }
  }

  const budgetBadge =
    budget?.alertLevel === '100'
      ? 'b-danger'
      : budget?.alertLevel === '80'
        ? 'b-warn'
        : budget?.alertLevel === '50'
          ? 'b-neutral'
          : 'b-ok';

  return (
    <AdminShell title="Trợ lý AI & vận hành thông minh">
      <div className="tabs mb-4">
        {([
          ['chat', 'Trợ lý AI'],
          ['anomalies', 'Cảnh báo bất thường'],
          ['briefs', 'Bản tin vận hành'],
          ['drafts', 'Đề xuất chờ duyệt'],
        ] as [Tab, string][]).map(([k, label]) => (
          <button key={k} type="button" className={`btn ${tab === k ? 'btn-primary' : ''}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>
      {budget && (
        <div className="card p-4 mb-4 flex flex-wrap gap-3 items-center">
          <span className={`badge ${budgetBadge}`}>Ngân sách AI: {budget.alertLevel === 'none' ? 'ổn định' : `${budget.alertLevel}%`}</span>
          <span className="text-sm muted">
            Hôm nay ${budget.usedTodayUsd.toFixed(3)} / ${budget.dailyCapUsd} · Tháng ${budget.usedMonthUsd.toFixed(2)} / ${budget.monthlyCapUsd}
          </span>
          {!budget.aiEnabled || budget.platformKill ? (
            <span className="badge b-danger">Trợ lý đang tắt — chỉ hiển thị thông báo fallback</span>
          ) : null}
        </div>
      )}
      {error && <div className="badge b-danger mb-3">{error}</div>}

      {tab === 'chat' && (
        <section className="grid xl:grid-cols-[1fr_.9fr] gap-5">
          <div className="card p-6 flex flex-col min-h-[420px]">
            <div className="flex-1 space-y-3 overflow-y-auto mb-4">
              {!chat.length && <p className="muted">Hỏi bằng tiếng Việt về doanh thu, quỹ ca, tồn kho, P&L… Số liệu luôn kèm nguồn báo cáo gốc.</p>}
              {chat.map((t, i) => (
                <div key={i} className={`p-3 rounded-xl ${t.role === 'user' ? 'bg-[color-mix(in_srgb,var(--accent)_12%,transparent)]' : ''}`}>
                  <div className="text-xs font-bold mb-1">{t.role === 'user' ? 'Bạn' : 'Trợ lý'}</div>
                  <div className="whitespace-pre-wrap">{t.text}</div>
                  {t.sources?.length ? (
                    <ul className="mt-2 text-xs space-y-1">
                      {t.sources.map((s, j) => (
                        <li key={j}>
                          <Link href={s.href} className="font-bold">{s.report}</Link>
                          <span className="muted"> · {s.period}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ))}
            </div>
            <form onSubmit={sendChat} className="flex gap-2">
              <input className="input flex-1" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Ví dụ: Doanh thu hôm nay và top món?" disabled={busy} />
              <button type="submit" className="btn btn-primary" disabled={busy}>Gửi</button>
            </form>
          </div>
          <article className="tile t-ai p-6">
            <span className="tile-label">Gợi ý nhanh</span>
            <ul className="text-sm space-y-2 mt-3">
              {['Doanh thu hôm nay', 'Top món bán chạy tháng này', 'Đối soát quỹ ca', 'Food cost %', 'KPI doanh thu'].map((q) => (
                <li key={q}>
                  <button type="button" className="btn w-full text-left" onClick={() => setMessage(q)}>{q}</button>
                </li>
              ))}
            </ul>
          </article>
        </section>
      )}

      {tab === 'anomalies' && (
        <section className="card p-6">
          <div className="flex gap-2 mb-4">
            <button type="button" className="btn btn-primary" disabled={readOnly} onClick={() => void scanAnomalies()}>Quét cảnh báo</button>
          </div>
          <table>
            <thead><tr><th>Mức</th><th>Loại</th><th>Diễn giải</th><th></th></tr></thead>
            <tbody>
              {anomalies.map((a) => (
                <tr key={a.id}>
                  <td><span className={`badge ${a.severity === 'CRITICAL' || a.severity === 'HIGH' ? 'b-danger' : 'b-warn'}`}>{a.severity}</span></td>
                  <td className="font-bold">{a.alertType}</td>
                  <td>{a.explanation}<div className="text-xs muted">So với nền {a.baselineValue} · đo {a.metricValue}</div></td>
                  <td>
                    {a.status === 'OPEN' ? (
                      <button type="button" className="btn" disabled={readOnly} onClick={() => void resolveAnomaly(a.id, 'RESOLVED')}>Đã xử lý</button>
                    ) : (
                      <span className="muted">{a.status}</span>
                    )}
                  </td>
                </tr>
              ))}
              {!anomalies.length && <tr><td colSpan={4} className="muted">Chưa có cảnh báo — bấm Quét cảnh báo để chạy luật.</td></tr>}
            </tbody>
          </table>
        </section>
      )}

      {tab === 'briefs' && (
        <section className="card p-6">
          <div className="flex gap-2 mb-4">
            <button type="button" className="btn btn-primary" disabled={readOnly} onClick={() => void genBrief('DAILY')}>Tạo bản tin ngày</button>
            <button type="button" className="btn" disabled={readOnly} onClick={() => void genBrief('WEEKLY')}>Tạo bản tin tuần</button>
          </div>
          <div className="space-y-4">
            {briefs.map((b) => {
              const headline = b.headline ?? b.contentMd.split('\n')[0]?.replace(/^#\s*/, '') ?? 'Bản tin';
              const body = b.summaryText ?? b.contentMd;
              const periodLabel = b.periodStart ? new Date(b.periodStart).toLocaleDateString('vi-VN') : '';
              return (
              <article key={b.id} className="p-4 rounded-xl" style={{ background: 'var(--surface-2)' }}>
                <div className="font-extrabold">{headline}</div>
                <div className="text-xs muted mb-2">{b.periodType} · {periodLabel}</div>
                <p className="whitespace-pre-wrap text-sm">{body}</p>
              </article>
            );})}
            {!briefs.length && <p className="muted">Chưa có bản tin — tạo mới để tổng hợp doanh thu, điểm nóng và việc cần làm.</p>}
          </div>
        </section>
      )}

      {tab === 'drafts' && (
        <section className="card p-6">
          <table>
            <thead><tr><th>Loại</th><th>Lý do</th><th>Hạn</th><th></th></tr></thead>
            <tbody>
              {drafts.map((d) => (
                <tr key={d.id}>
                  <td className="font-bold">{d.draftType}</td>
                  <td>{d.reason}</td>
                  <td>{new Date(d.expiresAt).toLocaleDateString('vi-VN')}</td>
                  <td className="flex gap-2">
                    {!readOnly && (
                      <>
                        <button type="button" className="btn btn-primary" onClick={() => void approveDraft(d.id)}>Duyệt</button>
                        <button type="button" className="btn" onClick={() => void rejectDraft(d.id)}>Từ chối</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {!drafts.length && <tr><td colSpan={4} className="muted">Không có đề xuất PENDING.</td></tr>}
            </tbody>
          </table>
        </section>
      )}
    </AdminShell>
  );
}