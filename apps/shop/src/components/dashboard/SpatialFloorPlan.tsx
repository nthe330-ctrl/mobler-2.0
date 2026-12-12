import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Table, TableStatus, Order, ReservationSlot } from '../../types/dashboard';
import { 
  Coffee, 
  DoorOpen, 
  Trees, 
  Layers, 
  Sparkles, 
  BookOpen, 
  Armchair, 
  Clock, 
  User, 
  Maximize2,
  ChevronRight,
  Info,
  Footprints,
  Lock,
  AlertTriangle
} from 'lucide-react';

export interface TableLockInfo {
  isAutoLocked: boolean;
  minutesLeft: number;
  reservationSlot?: ReservationSlot;
  lockEndTime?: string;
  reason?: string;
}

export type FloorId = 'floor1' | 'floor2';

interface FloorTablePlanProps {
  tables: Table[];
  orders: Order[];
  getEffectiveTableStatus: (table: Table) => TableStatus;
  getTableLockInfo?: (table: Table) => TableLockInfo;
  onSelectTable: (table: Table) => void;
  onSelectOrder: (order: Order) => void;
  selectedTimeMode: string;
  currentTimeStr?: string;
}

// ----------------------------------------------------------------------
// 1. SWITCH TAB UI (Segmented Control - Duy nhất 1 control chọn tầng)
// ----------------------------------------------------------------------
interface SwitchTabProps {
  activeFloor: FloorId;
  onChangeFloor: (floor: FloorId) => void;
}

function SwitchTab({ activeFloor, onChangeFloor }: SwitchTabProps) {
  return (
    <div 
      id="floor-switch-tab-container"
      className="w-full max-w-lg mx-auto bg-slate-950/90 p-1.5 rounded-2xl border-2 border-slate-800 shadow-inner flex items-center gap-1.5"
    >
      {/* Tab Tầng 1 */}
      <button
        id="switch-tab-btn-floor1"
        type="button"
        onClick={() => onChangeFloor('floor1')}
        className={`flex-1 min-h-[44px] py-2.5 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-extrabold transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer ${
          activeFloor === 'floor1'
            ? 'bg-gradient-to-r from-red-600 to-red-700 text-white shadow-lg shadow-red-900/50 ring-1 ring-white/20'
            : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
        }`}
      >
        <span className={`w-2.5 h-2.5 rounded-full ${activeFloor === 'floor1' ? 'bg-white animate-pulse' : 'bg-red-500'} shrink-0`} />
        <span className="tracking-wide">TẦNG 1</span>
        <span className="text-[10px] sm:text-[11px] font-normal opacity-85 hidden xs:inline">
          (Trệt & Quầy Bar)
        </span>
      </button>

      {/* Tab Tầng 2 */}
      <button
        id="switch-tab-btn-floor2"
        type="button"
        onClick={() => onChangeFloor('floor2')}
        className={`flex-1 min-h-[44px] py-2.5 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-extrabold transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer ${
          activeFloor === 'floor2'
            ? 'bg-gradient-to-r from-amber-600 to-amber-700 text-white shadow-lg shadow-amber-900/50 ring-1 ring-white/20'
            : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
        }`}
      >
        <span className={`w-2.5 h-2.5 rounded-full ${activeFloor === 'floor2' ? 'bg-white animate-pulse' : 'bg-amber-400'} shrink-0`} />
        <span className="tracking-wide">TẦNG 2</span>
        <span className="text-[10px] sm:text-[11px] font-normal opacity-85 hidden xs:inline">
          (Ban công ngoài trời)
        </span>
      </button>
    </div>
  );
}

// ----------------------------------------------------------------------
// 2. FLOOR BLUEPRINT DATA CONFIGURATION
// ----------------------------------------------------------------------
interface FloorBlueprintConfig {
  id: FloorId;
  floorTitle: string;
  capacityText: string;
  pulseDotClass: string;
  entranceHeader: {
    leftNode: React.ReactNode;
    rightNode: React.ReactNode;
  };
  zone1Title: string;
  tablePair1: [
    { tableId: string; label: string; icon?: React.ReactNode; labelClass?: string },
    { tableId: string; label: string; icon?: React.ReactNode; labelClass?: string }
  ];
  featureZone: {
    title: string;
    icon: React.ReactNode;
    badge: string;
    desc: string;
    gradientClass: string;
  };
  tablePair2: [
    { tableId: string; label: string; icon?: React.ReactNode; labelClass?: string },
    { tableId: string; label: string; icon?: React.ReactNode; labelClass?: string }
  ];
  footerBar: {
    leftNode: React.ReactNode;
    rightNode: React.ReactNode;
  };
}

const FLOOR_CONFIGS: Record<FloorId, FloorBlueprintConfig> = {
  floor1: {
    id: 'floor1',
    floorTitle: 'TẦNG 1 — QUẦY BAR & KHU TRONG NHÀ',
    capacityText: 'Sức chứa: 12 chỗ (Bàn 1-4)',
    pulseDotClass: 'bg-red-500 animate-pulse',
    entranceHeader: {
      leftNode: (
        <div className="flex items-center space-x-2 text-emerald-400 text-xs font-bold bg-emerald-950/60 px-3 py-1.5 rounded-lg border border-emerald-800/60">
          <DoorOpen size={16} />
          <span>Cửa Ra Vào Chính (Lối Vào)</span>
          <Footprints size={14} className="text-emerald-500 ml-1" />
        </div>
      ),
      rightNode: (
        <div className="text-xs text-amber-300/80 flex items-center space-x-1 font-mono bg-amber-950/40 px-2.5 py-1 rounded-lg border border-amber-900/40">
          <span>🪟 Cửa Sổ Kính Mặt Phố</span>
        </div>
      )
    },
    zone1Title: '┌─── KHU VỰC THƯỞNG THỨC CÀ PHÊ TẦNG TRỆT ───┐',
    tablePair1: [
      { tableId: 't1', label: '🪟 Cạnh Cửa Sổ Street-View' },
      { tableId: 't2', label: '🪴 Khu Trung Tâm (Gần Cây Xanh)' }
    ],
    featureZone: {
      title: 'QUẦY PHA CHẾ (BAR) & THU NGÂN CASHIER',
      icon: <Coffee size={18} className="text-amber-400" />,
      badge: 'Máy Espresso • POS',
      desc: 'Khu vực pha chế đồ uống, bánh ngọt & phục vụ order trực tiếp tại quầy',
      gradientClass: 'bg-gradient-to-r from-amber-950/40 via-amber-900/30 to-amber-950/40 border-amber-700/40 text-amber-300'
    },
    tablePair2: [
      { 
        tableId: 't3', 
        label: 'Góc Sofa Quiet Corner', 
        icon: <Armchair size={12} className="text-purple-400" /> 
      },
      { tableId: 't4', label: '☕ Bàn Cạnh Quầy Bar' }
    ],
    footerBar: {
      leftNode: (
        <div className="bg-purple-950/40 p-2.5 rounded-xl border border-purple-800/50 flex items-center justify-between text-purple-200 font-bold">
          <span className="flex items-center gap-1.5">
            <span>🪜 Cầu Thang Xoắn Lên Tầng 2</span>
          </span>
          <ChevronRight size={16} className="text-purple-400 animate-pulse" />
        </div>
      ),
      rightNode: (
        <div className="bg-slate-900/90 p-2 rounded-xl border border-slate-800 flex items-center justify-between gap-2 text-slate-300">
          <span className="text-[10px] font-bold text-slate-400 flex items-center gap-1 shrink-0">
            <span>🚪 Góc Cuối Quán (Kín Đáo):</span>
          </span>
          <div className="flex items-center gap-1.5">
            <span className="px-2 py-0.5 rounded-md bg-blue-950/70 border border-blue-800/60 text-blue-300 text-xs font-bold flex items-center gap-1" title="WC Nam riêng biệt">
              <span>🚹</span>
              <span>WC Nam</span>
            </span>
            <span className="px-2 py-0.5 rounded-md bg-pink-950/70 border border-pink-800/60 text-pink-300 text-xs font-bold flex items-center gap-1" title="WC Nữ riêng biệt">
              <span>🚺</span>
              <span>WC Nữ</span>
            </span>
          </div>
        </div>
      )
    }
  },
  floor2: {
    id: 'floor2',
    floorTitle: 'TẦNG 2 & BAN CÔNG NGOÀI TRỜI',
    capacityText: 'Sức chứa: 14 chỗ (Bàn 5-8)',
    pulseDotClass: 'bg-amber-400 animate-pulse',
    entranceHeader: {
      leftNode: (
        <div className="flex items-center space-x-2 text-purple-300 font-bold bg-purple-950/60 px-3 py-1.5 rounded-lg border border-purple-800/50">
          <span>🪜 Lối Cầu Thang Lên</span>
        </div>
      ),
      rightNode: (
        <div className="flex items-center space-x-1 text-slate-300 font-medium justify-end">
          <BookOpen size={14} className="text-blue-400" />
          <span>Khu Làm Việc & Đọc Sách</span>
        </div>
      )
    },
    zone1Title: '┌─── PHÒNG LÀM VIỆC & NHÓM TẦNG 2 ───┐',
    tablePair1: [
      { 
        tableId: 't5', 
        label: 'Bàn Họp / Làm Việc Nhóm (6 chỗ)', 
        icon: <Sparkles size={12} className="text-amber-400" /> 
      },
      { tableId: 't6', label: '📚 Góc Yên Tĩnh Đọc Sách' }
    ],
    featureZone: {
      title: 'KHU VỰC BAN CÔNG SÂN VƯỜN (OUTDOOR PATIO VIP)',
      icon: <Trees size={18} className="text-emerald-400" />,
      badge: 'Cây Xanh • Dù Che • View Phố',
      desc: 'Không gian thoáng mát ban đêm, thích hợp ngắm cảnh thành phố & thưởng thức cà phê',
      gradientClass: 'bg-gradient-to-r from-emerald-950/50 via-teal-900/40 to-emerald-950/50 border-emerald-700/50 text-emerald-300'
    },
    tablePair2: [
      { 
        tableId: 't7', 
        label: '🌱 Ban Công Sân Vườn (4 chỗ)', 
        labelClass: 'text-emerald-400' 
      },
      { 
        tableId: 't8', 
        label: '🌇 Ban Công View Phố (2 chỗ)', 
        labelClass: 'text-emerald-400' 
      }
    ],
    footerBar: {
      leftNode: (
        <div className="flex items-center gap-1 text-slate-400 text-xs">
          <Info size={14} className="text-amber-400 shrink-0" />
          <span>Khu vực ban công có dù che thời tiết</span>
        </div>
      ),
      rightNode: (
        <div className="flex items-center gap-1.5 text-xs text-slate-400">
          <span className="text-[11px]">WC Nam & Nữ: Góc khuất sau cùng T1</span>
          <span className="text-[10px] px-1 py-0.5 rounded bg-blue-950/60 text-blue-300 border border-blue-800/40 font-bold">🚹</span>
          <span className="text-[10px] px-1 py-0.5 rounded bg-pink-950/60 text-pink-300 border border-pink-800/40 font-bold">🚺</span>
        </div>
      )
    }
  }
};

// ----------------------------------------------------------------------
// 3. TABLE PLAN COMPONENT (Render duy nhất sơ đồ tầng đang active)
// ----------------------------------------------------------------------
interface TablePlanProps {
  key?: React.Key;
  floorConfig: FloorBlueprintConfig;
  renderTableNode: (tableId: string) => React.ReactNode;
}

function TablePlan({ floorConfig, renderTableNode }: TablePlanProps) {
  return (
    <motion.div
      key={floorConfig.id}
      id={`table-plan-${floorConfig.id}`}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      transition={{ duration: 0.25, ease: 'easeInOut' }}
      className="relative bg-slate-950/90 rounded-2xl border-2 border-slate-800 p-4 sm:p-6 space-y-4 overflow-hidden shadow-2xl"
    >
      {/* Floor Badge & Header info */}
      <div className="flex flex-col xs:flex-row xs:items-center justify-between gap-2 border-b border-slate-800/80 pb-3.5">
        <div className="flex items-center space-x-2.5">
          <span className={`w-3 h-3 rounded-full ${floorConfig.pulseDotClass} shrink-0`} />
          <h4 className="font-extrabold text-white text-sm sm:text-base tracking-wide">
            {floorConfig.floorTitle}
          </h4>
        </div>
        <span className="self-start xs:self-auto text-[11px] font-mono text-slate-300 bg-slate-900 px-3 py-1 rounded-lg border border-slate-800">
          {floorConfig.capacityText}
        </span>
      </div>

      {/* Architectural Layout Map Canvas */}
      <div 
        id="floor-blueprint-canvas"
        className="relative border-2 border-dashed border-slate-800 rounded-2xl p-3.5 sm:p-5 bg-gradient-to-b from-slate-900/50 to-slate-950/90 space-y-4 sm:space-y-5"
      >
        {/* Row 1: Entrance / Window Bar */}
        <div className="flex flex-wrap justify-between items-center gap-2 bg-slate-900/90 p-2.5 sm:p-3 rounded-xl border border-slate-800">
          {floorConfig.entranceHeader.leftNode}
          {floorConfig.entranceHeader.rightNode}
        </div>

        {/* Row 2: Tables Pair 1 */}
        <div className="space-y-2 relative">
          <div className="text-[10px] font-mono text-slate-500 uppercase tracking-widest text-center border-b border-slate-800/60 pb-1">
            {floorConfig.zone1Title}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
            {floorConfig.tablePair1.map((item) => (
              <div key={item.tableId} className="space-y-1">
                <span className={`text-[10px] font-bold text-slate-400 flex items-center gap-1 ${item.labelClass || ''}`}>
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {renderTableNode(item.tableId)}
              </div>
            ))}
          </div>
        </div>

        {/* Row 3: Feature Zone (Barista Counter or Balcony Patio VIP) */}
        <div className={`p-3.5 rounded-2xl border-2 space-y-2 relative ${floorConfig.featureZone.gradientClass}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold border-b border-white/10 pb-2">
            <span className="flex items-center gap-2">
              {floorConfig.featureZone.icon}
              {floorConfig.featureZone.title}
            </span>
            <span className="text-[10px] bg-black/30 px-2 py-0.5 rounded border border-white/15">
              {floorConfig.featureZone.badge}
            </span>
          </div>
          <p className="text-[11px] opacity-85 italic">
            {floorConfig.featureZone.desc}
          </p>
        </div>

        {/* Row 4: Tables Pair 2 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
          {floorConfig.tablePair2.map((item) => (
            <div key={item.tableId} className="space-y-1">
              <span className={`text-[10px] font-bold text-slate-400 flex items-center gap-1 ${item.labelClass || ''}`}>
                {item.icon}
                <span>{item.label}</span>
              </span>
              {renderTableNode(item.tableId)}
            </div>
          ))}
        </div>

        {/* Row 5: Footer Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-800/80 text-xs">
          {floorConfig.footerBar.leftNode}
          {floorConfig.footerBar.rightNode}
        </div>
      </div>
    </motion.div>
  );
}

// ----------------------------------------------------------------------
// 4. MAIN FLOOR TABLE PLAN COMPONENT
// ----------------------------------------------------------------------
export function FloorTablePlan({
  tables,
  orders,
  getEffectiveTableStatus,
  getTableLockInfo,
  onSelectTable,
  onSelectOrder,
  selectedTimeMode,
  currentTimeStr = '18:30'
}: FloorTablePlanProps) {
  // DUY NHẤT 1 STATE để chuyển đổi tầng
  const [activeFloor, setActiveFloor] = useState<FloorId>('floor1');

  const getStatusColorClass = (status: TableStatus) => {
    switch (status) {
      case 'available':
        return {
          bg: 'bg-emerald-50 hover:bg-emerald-100/90 border-emerald-400 text-emerald-900',
          badge: 'bg-emerald-500 text-white',
          glow: 'group-hover:shadow-emerald-200',
          dot: 'bg-emerald-500'
        };
      case 'occupied':
        return {
          bg: 'bg-rose-50 hover:bg-rose-100/90 border-rose-400 text-rose-900',
          badge: 'bg-rose-600 text-white',
          glow: 'group-hover:shadow-rose-200',
          dot: 'bg-rose-500 animate-pulse'
        };
      case 'reserved':
        return {
          bg: 'bg-amber-50 hover:bg-amber-100/90 border-amber-400 text-amber-900',
          badge: 'bg-amber-500 text-white',
          glow: 'group-hover:shadow-amber-200',
          dot: 'bg-amber-500'
        };
      case 'locked':
        return {
          bg: 'bg-purple-50 hover:bg-purple-100/90 border-purple-500 text-purple-950 shadow-sm ring-2 ring-purple-400/50',
          badge: 'bg-purple-700 text-white',
          glow: 'group-hover:shadow-purple-300',
          dot: 'bg-purple-600 animate-ping'
        };
      case 'broken':
        return {
          bg: 'bg-gray-100 hover:bg-gray-200 border-gray-300 text-gray-500',
          badge: 'bg-gray-400 text-white',
          glow: '',
          dot: 'bg-gray-400'
        };
    }
  };

  const renderTableNode = (tableId: string) => {
    const table = tables.find(t => t.id === tableId);
    if (!table) return null;

    const status = getEffectiveTableStatus(table);
    const lockInfo = getTableLockInfo ? getTableLockInfo(table) : { isAutoLocked: status === 'locked', minutesLeft: 30 };
    const isLocked = status === 'locked' || lockInfo.isAutoLocked;
    const color = getStatusColorClass(status);
    const activeOrder = orders.find(
      o => o.tableId === table.id && (o.status === 'preparing' || o.status === 'served')
    );

    return (
      <div
        key={table.id}
        id={`table-card-${table.id}`}
        onClick={() => onSelectTable(table)}
        className={`relative p-3.5 rounded-2xl border-2 transition-all cursor-pointer shadow-sm hover:shadow-lg hover:-translate-y-0.5 ${color.bg} ${color.glow} group z-10 flex flex-col justify-between`}
      >
        {/* Top bar: name & status dot */}
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center space-x-1.5">
            <span className={`w-2.5 h-2.5 rounded-full ${color.dot} shrink-0`} />
            <span className="font-extrabold text-sm text-gray-900 group-hover:text-red-700 transition-colors">
              {table.name}
            </span>
          </div>
          {isLocked ? (
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-purple-700 text-white flex items-center gap-0.5 shrink-0 shadow-sm">
              <Lock size={10} />
              <span>Khóa 2h</span>
            </span>
          ) : (
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-black/5 text-gray-700 shrink-0">
              {table.seats} chỗ
            </span>
          )}
        </div>

        {/* Content detail inside table box */}
        <div className="my-1.5 min-h-[38px] flex flex-col justify-center">
          {isLocked ? (
            <div className="bg-purple-100/90 p-1.5 rounded-lg border border-purple-300 text-[11px] text-purple-950 font-medium">
              <div className="flex items-center justify-between font-bold text-purple-900">
                <span className="flex items-center gap-1">
                  <Lock size={11} className="text-purple-700" />
                  Đóng bàn ({lockInfo.minutesLeft}p)
                </span>
                <span className="text-[9px] bg-purple-200 text-purple-900 px-1 py-0.2 rounded font-mono">
                  ≤ 30p
                </span>
              </div>
              <p className="text-[10px] text-purple-800 truncate mt-0.5 font-semibold">
                👤 {lockInfo.reservationSlot?.customerName || 'Khách đặt'} ({lockInfo.reservationSlot?.timeSlot.split(' - ')[0] || table.reservationTime})
              </p>
            </div>
          ) : status === 'occupied' && activeOrder ? (
            <div 
              onClick={(e) => {
                e.stopPropagation();
                onSelectOrder(activeOrder);
              }}
              className="bg-white/90 backdrop-blur-sm p-1.5 rounded-lg border border-rose-200 text-[11px] hover:border-rose-400"
            >
              <div className="flex justify-between font-bold text-rose-900">
                <span className="truncate">{activeOrder.orderCode || 'Đơn trực tiếp'}</span>
                <span className="ml-1 shrink-0">{activeOrder.total.toLocaleString()}đ</span>
              </div>
              <p className="text-[10px] text-gray-600 truncate mt-0.5">
                👤 {activeOrder.bookerName || 'Khách vãng lai'}
              </p>
            </div>
          ) : status === 'reserved' && table.reservationTime ? (
            <div className="bg-amber-100/80 p-1.5 rounded-lg border border-amber-300 text-[11px] text-amber-900 font-medium text-center">
              ⏰ Đặt lúc <strong className="font-bold">{table.reservationTime}</strong>
            </div>
          ) : status === 'broken' ? (
            <p className="text-[11px] text-gray-400 italic text-center">Đang bảo trì</p>
          ) : (
            <p className="text-[11px] text-emerald-700 font-medium text-center">✓ Sẵn sàng đón khách</p>
          )}
        </div>

        {/* Footer info */}
        <div className="text-[10px] text-gray-500 pt-1 border-t border-black/5 flex justify-between items-center">
          <span className="truncate font-medium">
            {isLocked
              ? `🔒 Tạm khóa (Còn ${lockInfo.minutesLeft}p)`
              : status === 'available'
              ? 'Bàn trống'
              : status === 'occupied'
              ? 'Đang dùng món'
              : status === 'reserved'
              ? 'Đã giữ chỗ'
              : 'Tạm dừng'}
          </span>
          <span className="font-bold text-red-600 group-hover:underline">Chi tiết →</span>
        </div>
      </div>
    );
  };

  return (
    <div 
      id="floor-table-plan-container"
      className="bg-slate-900 text-white rounded-3xl p-4 sm:p-6 border border-slate-800 shadow-xl space-y-5"
    >
      {/* Top Header with info */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center space-x-2">
            <span className="p-2 bg-red-600/20 text-red-400 rounded-xl border border-red-500/30">
              <Layers size={20} />
            </span>
            <h3 className="text-lg sm:text-xl font-bold text-white">Sơ đồ Cấu trúc Không gian Quán</h3>
            <span className="text-xs bg-amber-400/20 text-amber-300 px-2.5 py-0.5 rounded-full border border-amber-400/30 font-bold hidden sm:inline">
              Kiến trúc Không gian
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Bản đồ trực quan hiển thị vị trí thực tế của từng bàn, quầy pha chế, cầu thang & khu vực ngoài trời.
          </p>
        </div>

        {/* Floor indicator badge */}
        <div className="flex items-center gap-2 self-start md:self-auto text-xs font-mono text-slate-400">
          <span>Thời gian:</span>
          <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-bold text-amber-300">
            {currentTimeStr}
          </span>
        </div>
      </div>

      {/* DUY NHẤT 1 SWITCH TAB UI Ở TRÊN CÙNG */}
      <div className="space-y-1">
        <p className="text-center text-[11px] font-bold uppercase tracking-widest text-slate-400">
          Chọn tầng hiển thị
        </p>
        <SwitchTab activeFloor={activeFloor} onChangeFloor={setActiveFloor} />
      </div>

      {/* SƠ ĐỒ BÀN TƯƠNG ỨNG VỚI TẦNG ĐƯỢC CHỌN (CHỈ RENDER TẦNG ACTIVE) */}
      <div id="floor-active-blueprint-wrapper" className="w-full">
        <AnimatePresence mode="wait">
          <TablePlan 
            key={activeFloor}
            floorConfig={FLOOR_CONFIGS[activeFloor]} 
            renderTableNode={renderTableNode} 
          />
        </AnimatePresence>
      </div>

      {/* Map Legend & Summary Bar */}
      <div 
        id="floor-plan-legend"
        className="bg-slate-950/90 p-3.5 sm:p-4 rounded-2xl border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300"
      >
        <div className="flex flex-wrap items-center gap-x-4 sm:gap-x-5 gap-y-2 font-semibold">
          <span className="text-slate-400 font-bold">Chú thích:</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />Bàn Trống</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />Đang Có Khách</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-amber-500" />Đã Đặt Giữ Chỗ</span>
          <span className="flex items-center gap-1.5 text-purple-300"><span className="w-2.5 h-2.5 rounded-full bg-purple-500 animate-ping" />🔒 Tạm Khóa (Đóng bàn ≤30p)</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-gray-400" />Bảo Trì</span>
        </div>

        <span className="text-slate-400 text-[11px] italic w-full lg:w-auto">
          * Mẹo: Hệ thống tự động chuyển sang "🔒 Đóng bàn" khi còn ≤ 30 phút đón khách đặt trước.
        </span>
      </div>

    </div>
  );
}

// Default export alias for seamless integration
export default FloorTablePlan;
