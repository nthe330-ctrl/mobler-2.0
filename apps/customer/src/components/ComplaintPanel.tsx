import { useEffect, useState } from 'react';
import { MessageCircle, Send } from 'lucide-react';
import { useLanguage } from '@shared/context/LanguageContext';
import { COMPLAINT_REASONS, ComplaintReason, ComplaintRecord } from '@shared/complaints';
import { api } from '../services/api';

/** Bookings a guest may complain about: still upcoming, or ended without a visit (same list as the server). */
const COMPLAINABLE = ['pending', 'confirmed', 'cancelled', 'no_show', 'rejected', 'expired'];

/**
 * "Complain to MOBLER support" for one booking: the form the first time, then the
 * conversation with support until they close it. Only support sees it, never the shop.
 */
export default function ComplaintPanel({ bookingId, status }: { bookingId: string; status: string }) {
  const { t } = useLanguage();
  const [complaint, setComplaint] = useState<ComplaintRecord | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ComplaintReason | ''>('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getComplaints()
      .then(r => setComplaint(r.complaints.find(c => c.booking_id === bookingId) || null))
      .catch(() => setComplaint(null))
      .finally(() => setLoaded(true));
  }, [bookingId]);

  if (!loaded || (!complaint && !COMPLAINABLE.includes(status))) return null;

  const run = async (fn: () => Promise<{ complaint: ComplaintRecord }>) => {
    setBusy(true);
    setError(null);
    try {
      setComplaint((await fn()).complaint);
      setText('');
    } catch (err: any) {
      setError(err?.message || t('bookings.complaint.failed', ''));
    } finally {
      setBusy(false);
    }
  };
  const box = 'rounded-xl border px-3 py-2.5 text-xs space-y-2 border-slate-200 bg-slate-50 dark:bg-[#201A16] dark:border-[#3E3023]';
  const field = 'w-full rounded-lg border border-slate-300 dark:border-[#3E3023] bg-white dark:bg-transparent px-2 min-h-[40px] text-xs';

  if (!complaint) {
    if (!open) {
      return (
        <button type="button" onClick={() => setOpen(true)}
          className="w-full py-2.5 rounded-xl font-bold text-xs border border-slate-300 text-slate-700 dark:text-stone-200 dark:border-[#3E3023] flex items-center justify-center gap-1.5">
          <MessageCircle size={14} /> {t('bookings.complaint.open', '')}
        </button>
      );
    }
    return (
      <div className={box}>
        <p className="font-bold">{t('bookings.complaint.title', '')}</p>
        <p className="text-slate-500 dark:text-stone-400">{t('bookings.complaint.privacy', '')}</p>
        <select value={reason} onChange={e => setReason(e.target.value as ComplaintReason)} aria-label={t('bookings.complaint.reason', '')} className={field}>
          <option value="">{t('bookings.complaint.reason', '')}</option>
          {COMPLAINT_REASONS.map(r => <option key={r} value={r}>{t(`bookings.complaint.reason_${r}`, r)}</option>)}
        </select>
        <textarea value={text} onChange={e => setText(e.target.value)} maxLength={1000} rows={3}
          placeholder={t('bookings.complaint.note', '')} aria-label={t('bookings.complaint.note', '')} className={`${field} py-2`} />
        {error && <p role="alert" className="text-rose-700">{error}</p>}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={!reason || busy} onClick={() => reason && run(() => api.openComplaint(bookingId, reason, text.trim()))}
            className="py-2 rounded-lg font-bold bg-slate-900 text-white min-h-[40px] disabled:opacity-50">{t('bookings.complaint.send', '')}</button>
          <button type="button" onClick={() => setOpen(false)} className="py-2 rounded-lg font-bold border border-slate-300 min-h-[40px]">{t('bookings.complaint.cancel', '')}</button>
        </div>
      </div>
    );
  }

  const closed = complaint.status !== 'open';
  return (
    <div className={box}>
      <div className="flex items-center justify-between gap-2">
        <p className="font-bold">{t('bookings.complaint.title', '')}</p>
        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border">{t(`bookings.complaint.status_${complaint.status}`, complaint.status)}</span>
      </div>
      <p className="text-slate-500 dark:text-stone-400">{t(`bookings.complaint.reason_${complaint.reason}`, complaint.reason)}</p>
      <ul className="space-y-1.5" aria-live="polite">
        {complaint.messages.map((m, i) => (
          <li key={i} className={`rounded-lg px-2.5 py-1.5 ${m.from === 'support' ? 'bg-white dark:bg-[#2A2116] border border-slate-200 dark:border-[#3E3023]' : 'bg-slate-200/60 dark:bg-[#3E3023] ml-6'}`}>
            <p className="font-bold text-[10px]">{m.from === 'support' ? t('bookings.complaint.support', '') : t('bookings.complaint.you', '')}</p>
            <p className="whitespace-pre-wrap">{m.text}</p>
          </li>
        ))}
      </ul>
      {!closed && (
        <div className="flex gap-2">
          <input value={text} onChange={e => setText(e.target.value)} maxLength={1000}
            placeholder={t('bookings.complaint.message', '')} aria-label={t('bookings.complaint.message', '')} className={field} />
          <button type="button" disabled={!text.trim() || busy} onClick={() => run(() => api.sendComplaintMessage(complaint.id, text.trim()))}
            aria-label={t('bookings.complaint.send', '')} className="px-3 rounded-lg bg-slate-900 text-white min-h-[40px] disabled:opacity-50"><Send size={14} /></button>
        </div>
      )}
      {error && <p role="alert" className="text-rose-700">{error}</p>}
    </div>
  );
}
