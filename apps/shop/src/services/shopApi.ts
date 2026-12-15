import { HttpClient } from '@shared/api/http';
import { AvailabilityResponse, BookingDTO, BookingStatus, TableChangeReason, TableOperationalStatus } from '@shared/booking';
import { CoffeeShop } from '@shared/types';

/** Shop-app session is stored separately from the customer app's session. */
export const http = new HttpClient('mobler_shop_token');

export interface ShopUser {
  id: string;
  account_type: 'shop';
  phone: string;
  email: string;
  name: string;
  avatar: string;
  roles: string[];
  owned_shops: string[];
}

export type StaffRole = 'manager' | 'cashier' | 'server' | 'kitchen';
export const STAFF_ROLES: StaffRole[] = ['manager', 'cashier', 'server', 'kitchen'];
export interface StaffMember { id: string; shop_id: string; name: string; role: StaffRole; active: boolean; locked_until?: string | null; created_at: string }
export interface AuditEntry { id: string; at: string; staff_name?: string; action: string; entity: string; entity_id: string; reason?: string }

export interface ShopRegistration {
  owner_name: string;
  phone: string;
  email: string;
  password: string;
  shop: {
    name: string;
    address: string;
    phone?: string;
    openingHours?: string;
    description?: string;
    coverImage?: string;
    lat?: number;
    lng?: number;
  };
}

export const shopApi = {
  async register(payload: ShopRegistration) {
    const res = await http.post<{ token: string; user: ShopUser; shop: CoffeeShop }>('/shop/auth/register', payload);
    http.setToken(res.token);
    return res;
  },

  async login(identifier: string, password: string) {
    const res = await http.post<{ token: string; user: ShopUser }>('/shop/auth/login', { identifier, password });
    http.setToken(res.token);
    return res;
  },

  logout() {
    http.setToken(null);
  },

  me() {
    return http.get<{ user: ShopUser; shops: CoffeeShop[] }>('/auth/me');
  },

  updateShop(shopId: string, updates: Partial<CoffeeShop>) {
    return http.put<{ shop: CoffeeShop }>(`/merchant/shops/${shopId}`, updates);
  },

  /**
   * Uploads one photo and returns the URL to store on the shop. The server decides where
   * the bytes land — local disk or an S3 bucket — so the caller only ever handles the URL
   * it gets back. It rejects anything that is not a JPG/PNG/WEBP/GIF, and anything over 3MB.
   */
  uploadImage(shopId: string, dataUrl: string) {
    return http.post<{ url: string }>(`/merchant/shops/${shopId}/uploads`, { dataUrl });
  },

  getBookings(shopId: string, date?: string) {
    return http.get<{ bookings: BookingDTO[]; clock: { today: string; now: string }; reliability?: Record<string, { creditScore: number | null; suspected?: boolean }> }>(
      `/merchant/shops/${shopId}/bookings${date ? `?date=${date}` : ''}`
    );
  },

  getTables(shopId: string, date: string) {
    return http.get<AvailabilityResponse>(`/merchant/shops/${shopId}/tables?date=${date}`);
  },

  setBookingStatus(bookingId: string, status: BookingStatus, note?: string) {
    return http.put<{ booking: BookingDTO }>(`/merchant/bookings/${bookingId}/status`, { status, note });
  },

  /** QR check-in, the only way to `arrived`. `tableId` seats the party elsewhere when their table is still taken. */
  checkIn(code: string, expectedId?: string, tableId?: string) {
    return http.post<{ booking: BookingDTO }>('/merchant/bookings/check-in', {
      code, ...(expectedId ? { expected_booking_id: expectedId } : {}), ...(tableId ? { table_id: tableId } : {})
    });
  },

  /** Move a booking that is not seated yet to another table; the guest is told and may answer. */
  /** Report a booking the shop thinks is sabotage to MOBLER support (red-team D3); the guest is not told. */
  reportBooking(bookingId: string, note: string) {
    return http.post<{ report: { id: string; created_at: string } }>(`/merchant/bookings/${bookingId}/report`, { note });
  },

  changeBookingTable(bookingId: string, tableId: string, reason: TableChangeReason, note?: string) {
    return http.put<{ booking: BookingDTO }>(`/merchant/bookings/${bookingId}/table`, { table_id: tableId, reason, ...(note ? { note } : {}) });
  },

  /** Answer the guest's own edit of a booking (BKG-15). */
  answerBookingChange(bookingId: string, accept: boolean) {
    return http.put<{ booking: BookingDTO }>(`/merchant/bookings/${bookingId}/change-request`, { accept });
  },

  /** Confirm a no-show the sweeper recorded; only then does it count against the guest. */
  confirmNoShow(bookingId: string) {
    return http.post<{ booking: BookingDTO }>(`/merchant/bookings/${bookingId}/confirm-no-show`, {});
  },

  /** Ask one waiting guest whether they are still coming. Once per booking. */
  nudgeBooking(bookingId: string) {
    return http.post<{ booking: BookingDTO }>(`/merchant/bookings/${bookingId}/nudge`, {});
  },

  setTableStatus(shopId: string, tableCode: string, operational_status: TableOperationalStatus) {
    return http.put<{ table: any }>(`/merchant/shops/${shopId}/tables/${tableCode}/status`, { operational_status });
  },

  listStaff(shopId: string) {
    return http.get<{ staff: StaffMember[] }>(`/merchant/shops/${shopId}/staff`);
  },

  createStaff(shopId: string, body: { name: string; role: StaffRole; pin: string }) {
    return http.post<{ staff: StaffMember }>(`/merchant/shops/${shopId}/staff`, body);
  },

  updateStaff(shopId: string, staffId: string, body: Partial<{ name: string; role: StaffRole; pin: string; active: boolean }>) {
    return http.request<{ staff: StaffMember }>(`/merchant/shops/${shopId}/staff/${staffId}`, { method: 'PATCH', body: JSON.stringify(body) });
  },

  staffLogin(shopId: string, staffId: string, pin: string) {
    return http.post<{ session: string; staff: StaffMember }>(`/merchant/shops/${shopId}/staff/${staffId}/login`, { pin });
  },

  getAudit(shopId: string) {
    return http.get<{ entries: AuditEntry[] }>(`/merchant/shops/${shopId}/audit`);
  },

  getAnalytics(shopId: string) {
    return http.get<{ metrics: Record<string, number> }>(`/merchant/shops/${shopId}/analytics`);
  }
};
