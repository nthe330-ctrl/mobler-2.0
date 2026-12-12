import { useEffect, useRef, useState } from 'react';
import { Check, Globe } from 'lucide-react';
import { SUPPORTED_LANGUAGES, useLanguage, type Language } from '../context/LanguageContext';

/**
 * The language switch, shared by the shop dashboard and the customer app.
 *
 * It lives in `shared/` because all three sign-in screens want the same control and the
 * same behaviour; only the styling differs. Each app mounts its own LanguageProvider with
 * its own storage key, so switching language in one app never moves the other's — that
 * separation is the whole reason the shop app passes `mobler_shop_language`.
 *
 * It changes the language in React state, which re-renders every label — no page reload,
 * so nothing in progress is lost. The choice is written to this app's own storage key,
 * which is what keeps a staff member's preference out of the customer-facing app that
 * shares the same origin in production.
 *
 * Two places need it and they sit on opposite backgrounds:
 *  - `panel` (default) — a bordered row on white, in the sidebar and in Regional Preferences.
 *  - `glass` — a pill on the sign-in screen, which is dark artwork behind glass. It is NOT
 *    hidden on small screens like the decorative chips beside it: somebody who cannot read
 *    the current language has to reach this before they can read anything else, and the
 *    sign-in screen is the first thing they see.
 */
export default function LanguagePicker({
  variant = 'panel',
  buttonClassName
}: {
  variant?: 'panel' | 'glass';
  /**
   * Replaces the button's styling outright. The customer app's sign-in screen has a
   * light and a dark theme and styles its header controls with one `cauth-chip` class
   * that follows the theme; hard-coding white-on-dark here would leave this button
   * unreadable on the light one.
   */
  buttonClassName?: string;
}) {
  const glass = variant === 'glass';
  const { language, setLanguage, currentLanguageOption, t } = useLanguage();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  // A menu that stays open after a click elsewhere, or after Escape, reads as stuck.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const choose = (code: Language) => {
    setLanguage(code);
    setOpen(false);
  };

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('shop.regional.language')}
        className={
          buttonClassName ??
          (glass
            ? 'flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-3.5 py-2 text-xs text-white/90 shadow-lg backdrop-blur-xl hover:bg-white/20'
            : 'w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-sm hover:border-red-600')
        }
      >
        <span className="flex items-center gap-2 min-w-0">
          <Globe size={glass ? 14 : 16} className="shrink-0" />
          {/* The native name here too, matching the list this button opens. Showing
              "Traditional Chinese" on the button and 繁體中文 inside it reads as two
              different languages, and the English one is the half a reader of that
              language may not recognise. */}
          <span className={glass ? 'truncate font-bold' : 'truncate font-bold text-gray-800'}>
            {currentLanguageOption.flag} {currentLanguageOption.nativeName}
          </span>
        </span>
        {!glass && <span className="text-[11px] font-mono text-gray-400">{language}</span>}
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label={t('shop.regional.language')}
          className={`absolute z-50 mt-1 ${glass ? 'right-0 w-48' : 'left-0 right-0'} rounded-xl border border-gray-200 bg-white py-1 shadow-xl`}
        >
          {SUPPORTED_LANGUAGES.map(opt => (
            <li key={opt.code}>
              <button
                type="button"
                role="option"
                aria-selected={opt.code === language}
                onClick={() => choose(opt.code)}
                className={`w-full flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-50 ${
                  opt.code === language ? 'font-bold text-red-700' : 'text-gray-700'
                }`}
              >
                <span aria-hidden="true">{opt.flag}</span>
                {/* Each language is listed in its OWN script, not in English. Somebody
                    opens this menu precisely because the interface is in a language they
                    cannot read, so "Thai" is the one label a Thai reader may not recognise
                    — ไทย they always will. `name` stays for aria/debug use. */}
                <span className="flex-1 truncate">{opt.nativeName}</span>
                {opt.code === language && <Check size={15} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
