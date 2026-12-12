import React, { useState } from 'react';
import { 
  Store, 
  MapPin, 
  Phone, 
  Clock, 
  Save, 
  CheckCircle2, 
  X, 
  Coffee, 
  Wifi, 
  Car, 
  CreditCard, 
  Camera, 
  AlertCircle,
  Percent,
  Sliders,
  Bell,
  ShieldCheck,
  Building
} from 'lucide-react';
import { mockShopInfo } from '../../data/dashboardMock';
import { ShopInfo } from '../../types/dashboard';

export default function ShopSettingsView() {
  const [shop, setShop] = useState<ShopInfo>(mockShopInfo);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const triggerToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    triggerToast('Đã lưu cấu hình & thông tin quán cà phê thành công!');
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      {toastMessage && (
        <div className="fixed top-6 right-6 z-[110] bg-slate-900 text-white px-5 py-3.5 rounded-2xl shadow-2xl flex items-center space-x-3 border border-slate-700 animate-in fade-in slide-in-from-top-4 duration-200">
          <CheckCircle2 size={20} className="text-emerald-400 shrink-0" />
          <span className="text-sm font-semibold">{toastMessage}</span>
          <button onClick={() => setToastMessage(null)} className="text-slate-400 hover:text-white ml-2">
            <X size={16} />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="bg-white p-6 rounded-2xl border border-gray-200/80 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-3">
            <h2 className="text-2xl font-extrabold text-gray-900">Cấu hình & Hồ sơ Quán</h2>
            <span className="bg-emerald-50 text-emerald-700 text-xs font-bold px-3 py-1 rounded-full border border-emerald-200 flex items-center gap-1.5">
              <Store size={14} />
              <span>Đang hoạt động</span>
            </span>
          </div>
          <p className="text-gray-500 text-sm mt-1">
            Quản lý địa chỉ, thời gian mở cửa, quy tắc khóa bàn trước giờ đặt và các tiện ích phục vụ khách.
          </p>
        </div>

        <button
          onClick={handleSave}
          className="flex items-center space-x-2 bg-gradient-to-r from-red-600 to-rose-600 text-white px-6 py-2.5 rounded-xl font-bold shadow-md shadow-red-600/25 hover:from-red-700 hover:to-rose-700 transition-all text-sm cursor-pointer shrink-0"
        >
          <Save size={18} />
          <span>Lưu Cấu Hình</span>
        </button>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Basic info card */}
        <div className="bg-white p-6 rounded-2xl border border-gray-200/80 shadow-sm space-y-5">
          <h3 className="text-base font-extrabold text-gray-900 border-b pb-3 border-gray-100 flex items-center gap-2">
            <Building size={18} className="text-red-600" />
            <span>Thông tin thương hiệu quán</span>
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1.5">Tên quán cà phê</label>
              <input 
                type="text"
                value={shop.name}
                onChange={(e) => setShop({ ...shop, name: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-600 focus:bg-white text-sm font-bold"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1.5">Số điện thoại hotline</label>
              <input 
                type="text"
                value={shop.phone}
                onChange={(e) => setShop({ ...shop, phone: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-600 focus:bg-white text-sm font-bold"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-gray-700 mb-1.5">Địa chỉ quán</label>
              <input 
                type="text"
                value={shop.address}
                onChange={(e) => setShop({ ...shop, address: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-600 focus:bg-white text-sm font-semibold"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1.5">Giờ mở cửa</label>
              <input 
                type="text"
                value={shop.openTime}
                onChange={(e) => setShop({ ...shop, openTime: e.target.value })}
                placeholder="07:00"
                className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-600 focus:bg-white text-sm font-bold"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1.5">Giờ đóng cửa</label>
              <input 
                type="text"
                value={shop.closeTime}
                onChange={(e) => setShop({ ...shop, closeTime: e.target.value })}
                placeholder="22:30"
                className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-600 focus:bg-white text-sm font-bold"
              />
            </div>
          </div>
        </div>

        {/* Spatial & Table Settings */}
        <div className="bg-white p-6 rounded-2xl border border-gray-200/80 shadow-sm space-y-5">
          <h3 className="text-base font-extrabold text-gray-900 border-b pb-3 border-gray-100 flex items-center gap-2">
            <Sliders size={18} className="text-red-600" />
            <span>Quy tắc vận hành & Tự động khóa bàn</span>
          </h3>

          <div className="space-y-4">
            <div className="p-4 bg-amber-50/70 rounded-2xl border border-amber-200 flex items-start space-x-3">
              <AlertCircle size={20} className="text-amber-700 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 space-y-1">
                <p className="font-bold">Tính năng Tự động khóa bàn trước giờ hẹn (Auto-lock 30 phút)</p>
                <p className="leading-relaxed">
                  Hệ thống tự động chuyển trạng thái bàn sang <strong>Đã khóa tạm thời (Khóa trước hẹn)</strong> trước giờ khách đặt 30 phút để nhân viên chuẩn bị và tránh trùng bàn.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl border border-gray-200 bg-gray-50/60 flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-gray-900">Thời gian khóa bàn trước giờ hẹn</p>
                  <p className="text-[11px] text-gray-500">Mặc định: 30 phút trước giờ nhận bàn</p>
                </div>
                <span className="text-xs font-extrabold bg-red-100 text-red-700 px-3 py-1 rounded-lg">
                  30 Phút
                </span>
              </div>

              <div className="p-4 rounded-xl border border-gray-200 bg-gray-50/60 flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-gray-900">Thời gian giữ bàn tối đa khi trễ</p>
                  <p className="text-[11px] text-gray-500">Tự động hủy đặt bàn nếu khách không đến</p>
                </div>
                <span className="text-xs font-extrabold bg-blue-100 text-blue-700 px-3 py-1 rounded-lg">
                  15 Phút
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Facilities & Amenities */}
        <div className="bg-white p-6 rounded-2xl border border-gray-200/80 shadow-sm space-y-4">
          <h3 className="text-base font-extrabold text-gray-900 border-b pb-3 border-gray-100 flex items-center gap-2">
            <Wifi size={18} className="text-red-600" />
            <span>Tiện ích có sẵn tại quán</span>
          </h3>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Wifi tốc độ cao (1Gbps)', icon: <Wifi size={16} /> },
              { label: 'Bãi đỗ xe máy & ô tô', icon: <Car size={16} /> },
              { label: 'Thanh toán thẻ / Chuyển khoản', icon: <CreditCard size={16} /> },
              { label: 'Phòng máy lạnh & Không gian chill', icon: <Coffee size={16} /> },
            ].map((amenity, i) => (
              <div key={i} className="p-3 bg-gray-50 border border-gray-200 rounded-xl flex items-center space-x-2.5 text-xs font-bold text-gray-800">
                <span className="text-red-600">{amenity.icon}</span>
                <span>{amenity.label}</span>
              </div>
            ))}
          </div>
        </div>
      </form>
    </div>
  );
}
