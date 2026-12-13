import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '@shared/context/LanguageContext';

/** Bánh xe cuốn Năm + Tháng, kiểu bộ chọn ngày của iPhone.
 *
 *  Nó KHÔNG giữ trạng thái riêng: năm/tháng đang hiện luôn do component cha
 *  truyền vào, nên lịch bên dưới và bánh xe không bao giờ lệch nhau.
 *
 *  Cách chạy: mỗi cột là một khung cuốn dọc có "hít" vào ô giữa
 *  (CSS scroll-snap, mượt vì do trình duyệt lo), mờ dần hai đầu bằng mặt nạ
 *  chuyển sắc, và một dải sáng cố định đánh dấu ô đang chọn ở giữa.
 */

/** Chiều cao một ô (px) và số ô nhìn thấy cùng lúc.
 *  VISIBLE phải là số lẻ để luôn có đúng một ô nằm giữa. */
const ITEM_H = 32;
const VISIBLE = 5;
const PAD = ((VISIBLE - 1) / 2) * ITEM_H;
const BOX_H = VISIBLE * ITEM_H;
/** Cuốn xong thì chờ bấy nhiêu mili-giây mới chốt giá trị. */
const SETTLE_MS = 110;

interface WheelItem {
  value: number;
  label: string;
  /** Mốc quá khứ: vẫn hiện để đếm đủ 12 tháng, nhưng không cho chọn. */
  disabled?: boolean;
}

interface WheelColumnProps {
  items: WheelItem[];
  value: number;
  onPick: (next: number) => void;
  isLight: boolean;
  ariaLabel: string;
  testId: string;
}

function WheelColumn({ items, value, onPick, isLight, ariaLabel, testId }: WheelColumnProps) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const settleTimer = useRef<number | null>(null);
  const rafBusy = useRef(false);

  const index = useMemo(() => {
    const found = items.findIndex((it) => it.value === value);
    return found < 0 ? 0 : found;
  }, [items, value]);

  /** Ô đang ở giữa trong lúc ngón tay còn cuốn — chỉ để tô đậm cho kịp mắt. */
  const [centerIndex, setCenterIndex] = useState(index);

  /** Giá trị đổi từ bên ngoài (bấm mũi tên, bấm "Hôm nay"…) → kéo về đúng ô. */
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const target = index * ITEM_H;
    if (Math.abs(el.scrollTop - target) < 2) {
      setCenterIndex(index);
      return;
    }
    el.scrollTop = target;
    setCenterIndex(index);
  }, [index]);

  const readIndex = useCallback(() => {
    const el = boxRef.current;
    if (!el) return index;
    const raw = Math.round(el.scrollTop / ITEM_H);
    return Math.min(items.length - 1, Math.max(0, raw));
  }, [index, items.length]);

  const handleScroll = useCallback(() => {
    // Tô đậm ô giữa theo ngón tay, nhưng mỗi khung hình chỉ tính một lần.
    if (!rafBusy.current) {
      rafBusy.current = true;
      requestAnimationFrame(() => {
        rafBusy.current = false;
        const live = readIndex();
        setCenterIndex((prev) => (prev === live ? prev : live));
      });
    }

    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      settleTimer.current = null;
      const el = boxRef.current;
      const landed = items[readIndex()];
      if (!el || !landed) return;

      // Dừng ở một mốc không cho chọn (tháng đã qua) → kéo về ô đang chọn.
      // Phải tự kéo ở đây, vì khi đó giá trị bên ngoài không đổi nên không có
      // lần vẽ lại nào để kéo giúp.
      if (landed.disabled) {
        el.scrollTo({ top: index * ITEM_H, behavior: 'smooth' });
        setCenterIndex(index);
        return;
      }

      if (landed.value !== value) {
        try {
          navigator.vibrate?.(8);
        } catch {
          /* Máy không hỗ trợ rung thì bỏ qua, không phải lỗi. */
        }
        onPick(landed.value);
      }
    }, SETTLE_MS);
  }, [index, items, onPick, readIndex, value]);

  useEffect(
    () => () => {
      if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    },
    []
  );

  const fade = 'linear-gradient(to bottom, transparent 0%, #000 26%, #000 74%, transparent 100%)';

  return (
    <div
      ref={boxRef}
      role="listbox"
      aria-label={ariaLabel}
      data-testid={testId}
      onScroll={handleScroll}
      className="no-scrollbar relative overflow-y-scroll overscroll-contain"
      style={{
        height: BOX_H,
        scrollSnapType: 'y mandatory',
        WebkitOverflowScrolling: 'touch',
        maskImage: fade,
        WebkitMaskImage: fade
      }}
    >
      <div style={{ height: PAD }} />
      {items.map((item, i) => {
        const isCenter = i === centerIndex;
        const dist = Math.abs(i - centerIndex);
        return (
          <button
            key={item.value}
            type="button"
            role="option"
            aria-selected={item.value === value}
            disabled={item.disabled}
            onClick={() => {
              if (!item.disabled && item.value !== value) onPick(item.value);
            }}
            className={`w-full flex items-center justify-center font-bold transition-[color,font-size] duration-150 ${
              item.disabled ? 'cursor-not-allowed' : ''
            } ${
              isCenter
                ? isLight
                  ? 'text-[#800020]'
                  : 'text-[#D4AF37]'
                : isLight
                  ? 'text-slate-500'
                  : 'text-[#A48F7A]'
            }`}
            style={{
              height: ITEM_H,
              scrollSnapAlign: 'center',
              fontSize: isCenter ? 17 : 15,
              opacity: item.disabled ? 0.3 : dist >= 2 ? 0.55 : 1
            }}
          >
            {item.label}
          </button>
        );
      })}
      <div style={{ height: PAD }} />
    </div>
  );
}

interface MonthYearWheelProps {
  /** Năm và tháng (0–11) đang hiện trên lịch. */
  year: number;
  month: number;
  /** Khoảng cho chọn: từ tháng hiện tại của máy tới tháng 12 của maxYear. */
  minYear: number;
  minMonth: number;
  maxYear: number;
  onChange: (year: number, month: number) => void;
  isLight: boolean;
}

export default function MonthYearWheel({
  year,
  month,
  minYear,
  minMonth,
  maxYear,
  onChange,
  isLight
}: MonthYearWheelProps) {
  const { t, language } = useLanguage();

  const yearItems = useMemo<WheelItem[]>(() => {
    const out: WheelItem[] = [];
    for (let y = minYear; y <= maxYear; y++) {
      out.push({ value: y, label: language === 'zh-TW' ? `${y}年` : String(y) });
    }
    return out;
  }, [language, maxYear, minYear]);

  const monthItems = useMemo<WheelItem[]>(() => {
    const name = (m: number) => {
      if (language === 'zh-TW') return `${m + 1}月`;
      if (language === 'en') return new Date(2001, m, 1).toLocaleDateString('en-US', { month: 'short' });
      if (language === 'th') return new Date(2001, m, 1).toLocaleDateString('th-TH', { month: 'short' });
      return `Th.${m + 1}`;
    };
    // Luôn đủ 12 tháng; tháng đã qua của năm nay thì hiện mờ và không cho chọn.
    return Array.from({ length: 12 }, (_, m) => ({
      value: m,
      label: name(m),
      disabled: year === minYear && m < minMonth
    }));
  }, [language, minMonth, minYear, year]);

  /** Đổi năm có thể làm tháng đang chọn rơi vào quá khứ → kéo lên mốc gần nhất. */
  const pickYear = (nextYear: number) => {
    const safeMonth = nextYear === minYear && month < minMonth ? minMonth : month;
    if (nextYear !== year || safeMonth !== month) onChange(nextYear, safeMonth);
  };

  const pickMonth = (nextMonth: number) => {
    const safeMonth = year === minYear && nextMonth < minMonth ? minMonth : nextMonth;
    if (safeMonth !== month) onChange(year, safeMonth);
  };

  return (
    <div
      className={`relative mb-3.5 rounded-xl border overflow-hidden ${
        isLight ? 'bg-slate-50/70 border-slate-200' : 'bg-[#15110E] border-[#2E241B]'
      }`}
    >
      {/* Dải sáng cố định đánh dấu ô giữa — chữ chạy qua phía trên nó. */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute left-2 right-2 rounded-lg border ${
          isLight ? 'bg-white border-red-200' : 'bg-[#221A14] border-[#4A3B2C]'
        }`}
        style={{ top: (BOX_H - ITEM_H) / 2, height: ITEM_H }}
      />
      <div className="relative grid grid-cols-2">
        <WheelColumn
          items={yearItems}
          value={year}
          onPick={pickYear}
          isLight={isLight}
          ariaLabel={t('booking.wheelYear', 'Chọn năm')}
          testId="wheel-year"
        />
        <WheelColumn
          items={monthItems}
          value={month}
          onPick={pickMonth}
          isLight={isLight}
          ariaLabel={t('booking.wheelMonth', 'Chọn tháng')}
          testId="wheel-month"
        />
      </div>
    </div>
  );
}
