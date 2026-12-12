import { FormEvent, useState } from 'react';
import { apiBaseUrl } from '../api/http';

/**
 * Opened from the one-time link Mobler sends to the account holder (/reset-password?token=…).
 * Vietnamese only for now — shortcut: no i18n, translate if the link goes to non-Vietnamese users.
 */
export default function ResetPasswordPage() {
  const token = new URLSearchParams(window.location.search).get('token') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 6) return setError('Mật khẩu cần ít nhất 6 ký tự.');
    if (password !== confirm) return setError('Hai mật khẩu không khớp.');
    setState('busy');
    setError('');
    try {
      const res = await fetch(`${apiBaseUrl()}/api/auth/password-reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Không đặt lại được mật khẩu.');
      setState('done');
    } catch (err: any) {
      setError(err?.message || 'Không đặt lại được mật khẩu.');
      setState('idle');
    }
  };
  const input = 'w-full px-3.5 py-2.5 rounded-xl border border-gray-300 text-sm';
  return (
    <div className="min-h-[100dvh] flex items-center justify-center p-4 bg-gray-50">
      <form onSubmit={submit} className="w-full max-w-sm bg-white rounded-2xl p-6 space-y-4 shadow">
        <h1 className="font-black text-lg">Đặt lại mật khẩu</h1>
        {state === 'done' ? (
          <p className="text-sm">Đã đổi mật khẩu. <a className="font-bold underline" href="/">Đăng nhập</a></p>
        ) : !token ? (
          <p role="alert" className="text-sm text-rose-700">Liên kết không hợp lệ.</p>
        ) : (
          <>
            {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
            <label className="block text-xs font-bold">Mật khẩu mới<input className={input} type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
            <label className="block text-xs font-bold">Nhập lại<input className={input} type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} /></label>
            <button disabled={state === 'busy'} className="w-full py-2.5 rounded-xl bg-gray-900 text-white font-bold disabled:opacity-50">Lưu mật khẩu</button>
          </>
        )}
      </form>
    </div>
  );
}
