import fs from 'fs';
import type { ChosenAddon } from '../../shared/menuAddons';
import type { ComplaintRecord } from '../../shared/complaints';
import path from 'path';
import type { CurrencyCode } from '../../shared/currency';
import bcrypt from 'bcryptjs';
import { MOCK_SHOPS, MOCK_MENU } from '../../shared/data';
import { CoffeeShop, MenuItem, Review } from '../../shared/types';
import { DiningTable, FloorPlan, TableShape, emptyFloorPlan, liveTables } from '../../shared/floorPlan';
import {
  AccountType,
  BookingDTO,
  BookingStatus,
  TableOperationalStatus,
  isActiveBooking,
  slotsOverlap
} from '../../shared/booking';
import { DEFAULT_TIMEZONE, isValidTimezone, timezoneFromCoords } from '../../shared/timezone';
import { StoredCredit, initialCredit } from '../../shared/creditScore';

export const SCHEMA_VERSION = 12;
export const DEFAULT_SLOT_DURATION_MIN = Number(process.env.BOOKING_SLOT_DURATION_MIN || 120);

export interface UserRole {
  role: 'customer' | 'shop_owner' | 'shop_staff' | 'admin' | 'super_admin';
}

export interface UserRecord {
  id: string;
  /** Which app this account belongs to. Customer and shop accounts are fully separate. */
  account_type: AccountType;
  phone: string;
  email: string;
  password_hash: string;
  name: string;
  avatar: string;
  title: string;
  location: string;
  roles: ('customer' | 'shop_owner' | 'shop_staff' | 'admin' | 'super_admin')[];
  activeRole: 'customer' | 'shop_owner' | 'shop_staff' | 'admin' | 'super_admin';
  owned_shops: string[];
  staff_shops: { shop_id: string; permissions: string[] }[];
  badges: string[];
  /** Total shown on the rank bar. DERIVED — recomputed by syncUserAchievements as
   *  visits × POINTS_PER_VISIT + mission_points. Never add to it directly. */
  points: number;
  /** Rewards banked from unlocked missions. The only half of `points` that accumulates. */
  mission_points?: number;
  level: string;
  /** Personal achievements unlocked (id → ISO timestamp). Earned from real activity. */
  achievements?: { unlocked: Record<string, string>; updated_at: string };
  /** Reward vouchers granted by achievements, usable only by this customer. */
  wallet_vouchers?: any[];
  /**
   * Times a shop deliberately marked this customer as not having turned up. Kept as
   * dated entries rather than a running total so reliability can later be read as a
   * rate inside a window, and so a wrongly recorded one can be removed again.
   */
  no_show_history?: { booking_id: string; shop_id: string; at: string }[];
  /** Credit score v3 (customers only). Shop-facing; never sent to the customer. See shared/creditScore.ts. */
  credit?: StoredCredit;
  /** Set by an admin to lock the account: login and every existing token are refused. Never deleted, only cleared. */
  disabled?: { at: string; by: string; reason: string } | null;
  /** Tokens issued before this instant are refused (set by a password reset). */
  password_changed_at?: string;
  notifyPromos: boolean;
  notifyBookings: boolean;
  /** App language last chosen on a signed-in device; web push is written in it. Absent = vi. */
  language?: 'vi' | 'en' | 'zh-TW' | 'th';
  created_at: string;
  updated_at: string;
}

export type BookingRecord = BookingDTO;

export interface AdminAuditEntry {
  id: string;
  at: string;
  admin_id: string;
  admin_name: string;
  action: string;
  target_type: 'user' | 'shop';
  target_id: string;
  reason?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

export interface OrderRecord {
  id: string;
  /**
   * The currency this order was taken in, copied from the shop at the moment it was
   * created. It is deliberately a copy and not a lookup: a shop that later switches
   * currency must not rewrite what its past orders were worth.
   */
  currency_code?: CurrencyCode;
  order_code: string;
  shop_id: string;
  shop_name: string;
  user_id: string;
  user_name: string;
  table_id?: string;
  booking_id?: string;
  /** 'walk_in': rung up by staff at the till for a guest with no account or QR. */
  source?: 'walk_in';
  /** The party at the table this order belongs to (service_sessions). */
  session_id?: string;
  /** Set when this order's lines were moved into another order (merge); it is then cancelled. */
  merged_into?: string;
  /** Set on an order made by splitting lines off another. */
  split_from?: string;
  items: {
    product_id: string;
    name: string;
    price: number;
    quantity: number;
    selected_options?: {
      size?: string;
      sugar?: string;
      ice?: string;
      addons?: ChosenAddon[];
    };
    /** Set when staff priced the line by hand (F07): the menu price it replaced. */
    list_price?: number;
    note?: string;
  }[];
  subtotal: number;
  discount: number;
  total: number;
  status: 'pending' | 'preparing' | 'served' | 'paid' | 'cancelled';
  payment_method: 'cash' | 'momo' | 'vnpay' | 'card';
  payment_status: 'pending' | 'paid' | 'refunded';
  /** Shop/system voucher applied to this order, so per-customer limits can count uses. */
  voucher_code?: string;
  /** Orders merged in keep their own discount and code (owner 14/12/2026). */
  merged_vouchers?: { order_code: string; voucher_code?: string; discount: number }[];
  /** Money given back after payment. The order stays paid in its history; it no longer counts as revenue. */
  refund?: { amount: number; reason: string; by: string; at: string };
  note?: string;
  /** Who rang it up at the till (staff PIN session), when one was used. */
  staff_id?: string;
  staff_name?: string;
  /** Every status change: who, when, why. Append-only; a paid order is never silently rewritten. */
  status_history?: { from: OrderRecord['status']; to: OrderRecord['status']; at: string; by: string; reason?: string }[];
  created_at: string;
}

/**
 * Allowed order status changes. `paid` and `cancelled` are final: undoing a paid sale
 * must become a refund record (not built yet), never a status edit that erases revenue.
 */
export const ORDER_TRANSITIONS: Record<OrderRecord['status'], OrderRecord['status'][]> = {
  pending: ['preparing', 'served', 'paid', 'cancelled'],
  preparing: ['served', 'paid', 'cancelled'],
  served: ['paid', 'cancelled'],
  paid: [],
  cancelled: []
};

/** Only shop-confirmed payments count as realized revenue. */
export function isSettledOrder(order: Pick<OrderRecord, 'status' | 'payment_status'>): boolean {
  return order.status === 'paid' && order.payment_status === 'paid';
}

/**
 * Net takings: a sale counts on the day it was made, a refund comes off on the day it was given
 * (owner 15/12/2026), so a closed day's figure never changes afterwards. `onDay` picks the days.
 */
export function netRevenue(orders: OrderRecord[], onDay: (iso: string) => boolean = () => true): number {
  let total = 0;
  for (const o of orders) {
    if (o.status !== 'paid' || (o.payment_status !== 'paid' && o.payment_status !== 'refunded')) continue;
    if (onDay(o.created_at)) total += o.total || 0;
    if (o.refund && onDay(o.refund.at)) total -= o.refund.amount || 0;
  }
  return total;
}

export interface VoucherRecord {
  id: string;
  shop_id?: string;
  code: string;
  title: string;
  description: string;
  discount_type: 'percent' | 'fixed' | 'bogo' | 'free_item';
  discount_value: number;
  max_discount?: number;
  min_order?: number;
  target_audiences?: string[];
  start_date: string;
  end_date: string;
  usage_limit: number;
  used_count: number;
  per_customer_limit?: number;
  apply_to_all_customers?: boolean;
  status: 'active' | 'scheduled' | 'expired';
}

export type StaffRole = 'manager' | 'cashier' | 'server' | 'kitchen';

export interface StaffRecord {
  id: string;
  shop_id: string;
  name: string;
  role: StaffRole;
  pin_hash: string;
  active: boolean;
  /** Sessions issued before this instant are refused (PIN changed, role changed, deactivated). */
  sessions_valid_from: string;
  pin_failures: number;
  locked_until?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * One party being served, from sitting down (walk-in or booking check-in) to leaving.
 * Orders point at it; a table counts as occupied while an open session holds it.
 */
export interface ServiceSession {
  id: string;
  shop_id: string;
  status: 'open' | 'closed';
  kind: 'dine_in';
  /** Tables the party sits at now (more than one after merging tables). */
  table_ids: string[];
  /** Every table the party has used, append-only (the session_tables of the design). */
  table_log: { table_id: string; joined_at: string; left_at?: string }[];
  /** Bookings seated in this party (the session_bookings of the design); several after merging tables. */
  booking_ids: string[];
  customer_id?: string;
  guest_count: number;
  opened_at: string;
  opened_by: string;
  closed_at?: string;
  /** Set when this party was merged into another session. */
  merged_into?: string;
}

export interface AuditLogEntry {
  id: string;
  shop_id: string;
  at: string;
  /** The signed-in shop account (the device's login). */
  account_id: string;
  /** The person at the till, when a staff PIN session was used. Absent = the account owner. */
  staff_id?: string;
  staff_name?: string;
  action: string;
  entity: string;
  entity_id: string;
  reason?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

/** A shop's floor plan: what bookings read (published) and what the shop is editing (draft). */
export interface ShopFloorPlan {
  /** Bumped on every draft save, discard and publish; a save carrying an older one is refused. */
  version: number;
  published: FloorPlan;
  published_at?: string;
  published_by?: string;
  draft?: FloorPlan;
  /** Set when the plan was converted from the old fixed 8 tables; cleared on the shop's first publish. */
  needs_review?: boolean;
}

/** A table as booking and operations see it: the registry entry plus its live state. */
export type TableRecord = DiningTable & { operational_status: TableOperationalStatus };

export interface DatabaseSchema {
  schema_version?: number;
  users: UserRecord[];
  shops: CoffeeShop[];
  products: (MenuItem & {
    shop_id?: string;
    stock?: number;
    is_available?: boolean;
    sizeOptions?: { label: string; delta: number }[];
    sugarOptions?: string[];
    iceOptions?: string[];
  })[];
  /** Keyed by shop id. A shop with no entry has no tables. */
  floor_plans?: Record<string, ShopFloorPlan>;
  /** Live table state, apart from the plan so locking a table never touches a draft. Key `shop:table`. */
  table_states?: Record<string, { operational_status: TableOperationalStatus }>;
  bookings: BookingRecord[];
  orders: OrderRecord[];
  reviews: (Review & { shop_id: string; shop_reply?: string; replied_at?: string })[];
  vouchers: VoucherRecord[];
  favorites: { user_id: string; shop_id: string; created_at: string }[];
  /** Per-shop data owned by the shop (menu, vouchers…), created in the shop app. */
  shop_data?: Record<string, { menu?: any[]; vouchers?: any[] }>;
  /** Every admin action, append-only. Never holds a password or a password hash. */
  admin_audit?: AdminAuditEntry[];
  /** People who work a shop's till. Never deleted — deactivated — so old audit entries keep a name. */
  staff?: StaffRecord[];
  /** Shop-side actions (staff changes, order status, …). Append-only; never edited or removed. */
  audit_logs?: AuditLogEntry[];
  service_sessions?: ServiceSession[];
  /** Guests' complaints about bookings, seen by MOBLER support only. */
  complaints?: ComplaintRecord[];
  /** One-time password reset links. Only the SHA-256 of the token is stored. */
  password_resets?: { id: string; user_id: string; token_hash: string; expires_at: string; used_at?: string; created_by: string; created_at: string }[];
  /**
   * Browsers a person asked to be pushed to. One account can have several — a phone,
   * a laptop, a shop tablet — and each subscription belongs to exactly one browser.
   */
  push_subscriptions?: {
    id: string;
    user_id: string;
    endpoint: string;
    keys: { p256dh: string; auth: string };
    created_at: string;
    /** Consecutive send failures; a subscription the browser has dropped is pruned. */
    failures?: number;
  }[];
  notifications: {
    id: string;
    user_id: string;
    shop_id?: string;
    title: string;
    message: string;
    type: 'booking' | 'promo' | 'order' | 'system';
    is_read: boolean;
    created_at: string;
  }[];
}

const DB_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(process.cwd(), 'data');
const DB_FILE = path.join(DB_DIR, 'database.json');
/** The last good copy before the most recent write. */
const DB_BACKUP = path.join(DB_DIR, 'database.json.bak');

/** A database file that parses and has the core collections, or null. */
function readDatabaseFile(file: string): any | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return parsed && Array.isArray(parsed.users) && Array.isArray(parsed.shops) ? parsed : null;
  } catch {
    return null;
  }
}

export const DEMO_PASSWORD = '123456';

/**
 * The fixed 8 tables every shop used to get (pixel geometry, t1..t4 on floor 1, t5..t8 on
 * floor 2). Frozen here for converting old databases and for the demo seed ONLY — a shop
 * created today starts with no tables.
 */
const LEGACY_TABLES: { id: string; x: number; y: number; width: number; height: number; seats: number; type: TableShape }[] = [
  { id: 't1', x: 20, y: 20, width: 60, height: 60, seats: 2, type: 'round' },
  { id: 't2', x: 20, y: 120, width: 60, height: 60, seats: 2, type: 'round' },
  { id: 't3', x: 150, y: 20, width: 120, height: 80, seats: 4, type: 'rect' },
  { id: 't4', x: 150, y: 140, width: 120, height: 80, seats: 4, type: 'rect' },
  { id: 't5', x: 300, y: 20, width: 100, height: 200, seats: 6, type: 'sofa' },
  { id: 't6', x: 20, y: 240, width: 120, height: 80, seats: 4, type: 'rect' },
  { id: 't7', x: 180, y: 260, width: 60, height: 60, seats: 2, type: 'round' },
  { id: 't8', x: 280, y: 260, width: 60, height: 60, seats: 2, type: 'round' }
];
/** Old pixel geometry → grid cells. Every old coordinate is a multiple of 10. */
const LEGACY_PX_PER_CELL = 10;

/**
 * Converts old per-shop tables into a published plan. Table ids are KEPT (bookings point at
 * them), the code shown to people is the id upper-cased, photos are dropped (they were stock
 * photos, not the shop's own).
 */
export function legacyFloorPlan(tables: { id: string; x?: number; y?: number; width?: number; height?: number; seats?: number; type?: string }[]): FloorPlan {
  const plan = emptyFloorPlan();
  const floorOf = (id: string) => (/^t[5-8]$/.test(id) ? 'floor-2' : 'floor-1');
  const cell = (n: unknown) => Math.max(0, Math.round(Number(n) / LEGACY_PX_PER_CELL) || 0);
  for (const [id, name, sort] of [['floor-1', 'Tầng 1', 0], ['floor-2', 'Tầng 2', 1]] as const) {
    const mine = tables.filter(t => floorOf(t.id) === id);
    if (!mine.length) continue;
    plan.floors.push({
      id, name, sort,
      grid_cols: Math.max(40, ...mine.map(t => cell(t.x) + Math.max(1, cell(t.width)))),
      grid_rows: Math.max(32, ...mine.map(t => cell(t.y) + Math.max(1, cell(t.height))))
    });
    for (const t of mine) {
      const seats = Math.max(1, Number(t.seats) || 2);
      plan.tables.push({ id: t.id, floor_id: id, code: t.id.toUpperCase(), seats_min: 1, seats_max: seats, zone_tags: [], bookable_online: true, status: 'active' });
      const shape = (['round', 'rect', 'sofa'] as string[]).includes(String(t.type)) ? (t.type as TableShape) : 'rect';
      plan.layouts.push({ table_id: t.id, x: cell(t.x), y: cell(t.y), w: Math.max(1, cell(t.width)), h: Math.max(1, cell(t.height)), rotation: 0, shape });
    }
  }
  return plan;
}

// Default initial seed data
function createInitialSeed(): DatabaseSchema {
  const demoHash = bcrypt.hashSync(DEMO_PASSWORD, 10);
  const now = new Date().toISOString();

  // Customer accounts (used by the customer app)
  // Shop accounts (used by the shop app) — completely separate records, even for the same person.
  const users: UserRecord[] = [
    {
      id: 'usr-customer-1',
      account_type: 'customer',
      phone: '0908123789',
      email: 'hadinhc@gmail.com',
      password_hash: demoHash,
      name: 'Hà Đình C',
      avatar: 'https://api.dicebear.com/7.x/adventurer/svg?seed=CoffeeExplorer&backgroundColor=ffd5dc,ffdfbf',
      title: 'Thám Hiểm Gia',
      location: 'Quận 1, TP. Hồ Chí Minh',
      roles: ['customer'],
      activeRole: 'customer',
      owned_shops: [],
      staff_shops: [],
      badges: [],
      points: 0,
      level: 'New Explorer',
      achievements: { unlocked: {}, updated_at: now },
      wallet_vouchers: [],
      notifyPromos: true,
      notifyBookings: true,
      created_at: new Date('2026-01-15T08:00:00.000Z').toISOString(),
      updated_at: now
    },
    {
      id: 'usr-owner-1',
      account_type: 'shop',
      phone: '0912345678',
      email: 'owner@theworkshop.vn',
      password_hash: demoHash,
      name: 'Thảo',
      avatar: 'https://api.dicebear.com/7.x/adventurer/svg?seed=ShopOwnerThao&backgroundColor=d1f4ff,bfe6ff',
      title: 'Chủ Quán Cà Phê',
      location: 'Quận 1, TP. Hồ Chí Minh',
      roles: ['shop_owner'],
      activeRole: 'shop_owner',
      owned_shops: ['1', '3'],
      staff_shops: [],
      badges: ['Chủ Quán Tận Tâm'],
      points: 0,
      level: 'Merchant',
      notifyPromos: true,
      notifyBookings: true,
      created_at: new Date('2025-11-20T08:00:00.000Z').toISOString(),
      updated_at: now
    },
    {
      id: 'usr-admin-1',
      account_type: 'admin',
      phone: '0999999999',
      email: 'admin@mobler.vn',
      password_hash: demoHash,
      name: 'Mobler System Admin',
      avatar: 'https://api.dicebear.com/7.x/adventurer/svg?seed=MoblerAdmin&backgroundColor=e2e8f0,cbd5e1',
      title: 'Quản Trị Viên Hệ Thống',
      location: 'Trung tâm Vận hành Mobler',
      roles: ['admin', 'super_admin'],
      activeRole: 'admin',
      owned_shops: [],
      staff_shops: [],
      badges: ['Quản Trị Hệ Thống'],
      points: 0,
      level: 'System Administrator',
      notifyPromos: true,
      notifyBookings: true,
      created_at: new Date('2025-01-01T00:00:00.000Z').toISOString(),
      updated_at: now
    }
  ];

  const ownerOf: Record<string, string> = { '1': 'usr-owner-1', '3': 'usr-owner-1' };
  const shops: CoffeeShop[] = MOCK_SHOPS.map(shop => ({
    ...shop,
    rating: shop.rating || 4.8,
    reviewCount: shop.reviewCount || 128,
    // Seed shops are listed as partners so the demo can book them in real time.
    isPartner: true,
    ownerId: ownerOf[shop.id],
    bookingSettings: { autoConfirm: false, slotDurationMin: DEFAULT_SLOT_DURATION_MIN, acceptingBookings: true }
  }));

  // Menus are created by each shop in the shop app — nothing is pre-filled.
  const products: DatabaseSchema['products'] = [];

  // Demo seed only (a database that does not exist yet): the demo shops get the old 8 tables
  // so the public demo can be booked. Real shops are created through createShop, with none.
  const floor_plans: Record<string, ShopFloorPlan> = Object.fromEntries(
    shops.map(shop => [shop.id, { version: 1, published: legacyFloorPlan(LEGACY_TABLES), published_at: now }])
  );

  const bookings: BookingRecord[] = [];

  const orders: OrderRecord[] = [];

  const reviews: (Review & { shop_id: string; shop_reply?: string; replied_at?: string })[] = [];
  MOCK_SHOPS.forEach(shop => {
    if (shop.reviews && shop.reviews.length > 0) {
      shop.reviews.forEach(r => {
        reviews.push({
          ...r,
          shop_id: shop.id,
        });
      });
    }
  });

  const vouchers: VoucherRecord[] = [
    {
      id: 'vch-1',
      shop_id: '1',
      code: 'WELCOME20',
      title: 'Giảm 20% Đơn Đầu Tiên',
      description: 'Giảm tối đa 30.000đ cho khách hàng đặt bàn hoặc gọi món lần đầu tại quán.',
      discount_type: 'percent',
      discount_value: 20,
      max_discount: 30000,
      min_order: 50000,
      target_audiences: ['Khách mới'],
      start_date: '2026-01-01',
      end_date: '2026-12-31',
      usage_limit: 1000,
      used_count: 142,
      status: 'active'
    },
    {
      id: 'vch-2',
      shop_id: '1',
      code: 'BOGO_FRIDAY',
      title: 'Mua 1 Tặng 1 Cà Phê',
      description: 'Tặng ngay 1 thức uống cùng loại cho mọi hóa đơn từ 2 ly trở lên.',
      discount_type: 'bogo',
      discount_value: 100,
      min_order: 90000,
      target_audiences: ['Tất cả khách hàng'],
      start_date: '2026-01-01',
      end_date: '2026-12-31',
      usage_limit: 500,
      used_count: 88,
      status: 'active'
    },
    {
      id: 'vch-3',
      code: 'COFFEELOVER',
      title: 'Giảm 15.000đ Toàn Hệ Thống',
      description: 'Áp dụng cho mọi đơn đặt bàn và đồ uống tại tất cả các quán thuộc Mobler.',
      discount_type: 'fixed',
      discount_value: 15000,
      min_order: 60000,
      target_audiences: ['Thành viên Gold Explorer'],
      start_date: '2026-01-01',
      end_date: '2026-12-31',
      usage_limit: 2000,
      used_count: 450,
      status: 'active'
    }
  ];

  const favorites = [
    { user_id: 'usr-customer-1', shop_id: '1', created_at: new Date().toISOString() },
    { user_id: 'usr-customer-1', shop_id: '2', created_at: new Date().toISOString() }
  ];

  const notifications = [
    {
      id: 'notif-1',
      user_id: 'usr-customer-1',
      shop_id: '1',
      title: 'Đặt bàn thành công #BKG-8832',
      message: 'The Workshop Coffee đã xác nhận chỗ ngồi của bạn vào lúc 19:00 hôm nay.',
      type: 'booking' as const,
      is_read: false,
      created_at: new Date().toISOString()
    },
    {
      id: 'notif-2',
      user_id: 'usr-customer-1',
      title: 'Ưu đãi cuối tuần độc quyền',
      message: 'Nhận ngay Voucher giảm 20% khi ghé các quán có không gian Board Game.',
      type: 'promo' as const,
      is_read: true,
      created_at: new Date(Date.now() - 86400000).toISOString()
    }
  ];

  return {
    schema_version: SCHEMA_VERSION,
    push_subscriptions: [],
    staff: [],
    audit_logs: [],
    users,
    shops,
    products,
    floor_plans,
    table_states: {},
    bookings,
    orders,
    reviews,
    vouchers,
    favorites,
    notifications
  };
}

class DatabaseManager {
  private db: DatabaseSchema;

  constructor() {
    this.ensureDirectoryExists();
    this.db = this.loadDatabase();
  }

  private ensureDirectoryExists() {
    if (!fs.existsSync(DB_DIR)) {
      try {
        fs.mkdirSync(DB_DIR, { recursive: true });
      } catch (err) {
        console.warn('Failed to create data directory:', err);
      }
    }
  }

  private loadDatabase(): DatabaseSchema {
    // Seed ONLY when there is no database at all. An unreadable file is real data we failed
    // to read: seeding over it used to wipe every account and booking.
    if (!fs.existsSync(DB_FILE) && !fs.existsSync(DB_BACKUP)) {
      const seed = createInitialSeed();
      this.saveDatabase(seed);
      return seed;
    }
    for (const file of [DB_FILE, DB_BACKUP]) {
      const parsed = readDatabaseFile(file);
      if (!parsed) continue;
      if (file === DB_BACKUP && fs.existsSync(DB_FILE)) {
        // Set the broken file aside (never delete it) so the next save cannot copy it over the good backup.
        const aside = `${DB_FILE}.corrupt-${Date.now()}`;
        fs.renameSync(DB_FILE, aside);
        console.error(`[db] ${DB_FILE} is unreadable — moved it to ${aside} and loaded ${DB_BACKUP}`);
      }
      if ((parsed.schema_version || 1) < SCHEMA_VERSION) {
        // Kept until someone deletes it: the way back if a migration turns out wrong.
        fs.copyFileSync(file, `${DB_FILE}.pre-v${SCHEMA_VERSION}-${Date.now()}`);
      }
      const migrated = migrateDatabase(parsed);
      if (migrated.changed || file === DB_BACKUP) this.saveDatabase(migrated.db);
      return migrated.db;
    }
    throw new Error(`[db] ${DB_FILE} and ${DB_BACKUP} are both unreadable. Refusing to start so no data is overwritten; restore a backup into ${DB_DIR}.`);
  }

  public saveDatabase(dataToSave?: DatabaseSchema) {
    try {
      this.ensureDirectoryExists();
      const payload = dataToSave || this.db;
      // Write a temp file, then rename over the real one: a crash mid-write leaves the old file whole.
      const tmp = `${DB_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf-8');
      // DB_FILE is always valid here: load checked it and every write since was atomic.
      if (fs.existsSync(DB_FILE)) fs.copyFileSync(DB_FILE, DB_BACKUP);
      fs.renameSync(tmp, DB_FILE);
    } catch (e) {
      console.error('Error saving database to file:', e);
    }
  }

  public getRawDb(): DatabaseSchema {
    return this.db;
  }

  // User methods
  public findUserById(id: string): UserRecord | undefined {
    return this.db.users.find(u => u.id === id);
  }

  /** Accounts are looked up per app: a customer login never matches a shop account and vice versa. */
  public findUserByPhoneOrEmail(identifier: string, accountType?: AccountType): UserRecord | undefined {
    const raw = identifier.trim();
    const clean = raw.toLowerCase();
    const phone = raw.replace(/[\s.\-()]/g, '');
    return this.db.users.find(
      u =>
        (!accountType || u.account_type === accountType) &&
        (u.phone === phone || u.phone === raw || (u.email || '').toLowerCase() === clean)
    );
  }

  public createUser(user: UserRecord): UserRecord {
    this.db.users.push(user);
    this.saveDatabase();
    return user;
  }

  public updateUser(id: string, updates: Partial<UserRecord>): UserRecord | null {
    const idx = this.db.users.findIndex(u => u.id === id);
    if (idx === -1) return null;
    this.db.users[idx] = {
      ...this.db.users[idx],
      ...updates,
      updated_at: new Date().toISOString()
    };
    this.saveDatabase();
    return this.db.users[idx];
  }

  // Shop methods
  public getShops(): CoffeeShop[] {
    return this.db.shops;
  }

  public getShopById(id: string): CoffeeShop | undefined {
    return this.db.shops.find(s => s.id === id);
  }

  public updateShop(id: string, updates: Partial<CoffeeShop>): CoffeeShop | null {
    const idx = this.db.shops.findIndex(s => s.id === id);
    if (idx === -1) return null;
    this.db.shops[idx] = { ...this.db.shops[idx], ...updates };
    this.saveDatabase();
    return this.db.shops[idx];
  }

  // Product methods
  public getProductsByShopId(shopId: string) {
    return this.db.products.filter(p => p.shop_id === shopId);
  }

  // ---- Shop-owned collections (menu, vouchers) ----
  public getShopCollection(shopId: string, kind: 'menu' | 'vouchers'): any[] {
    return this.db.shop_data?.[shopId]?.[kind] || [];
  }

  public setShopCollection(shopId: string, kind: 'menu' | 'vouchers', items: any[]) {
    if (!this.db.shop_data) this.db.shop_data = {};
    if (!this.db.shop_data[shopId]) this.db.shop_data[shopId] = {};
    this.db.shop_data[shopId][kind] = items;
    this.saveDatabase();
    return items;
  }

  public updateProduct(id: string, updates: any) {
    const idx = this.db.products.findIndex(p => p.id === id);
    if (idx === -1) return null;
    this.db.products[idx] = { ...this.db.products[idx], ...updates };
    this.saveDatabase();
    return this.db.products[idx];
  }

  // Table methods
  // Floor plan repository: the only code that knows how plans and table state are stored.

  public getFloorPlan(shopId: string): ShopFloorPlan | undefined {
    return this.db.floor_plans?.[shopId];
  }

  public saveFloorPlan(shopId: string, plan: ShopFloorPlan) {
    (this.db.floor_plans ||= {})[shopId] = plan;
    this.saveDatabase();
  }

  private withState(shopId: string, t: DiningTable): TableRecord {
    return { ...t, operational_status: this.db.table_states?.[`${shopId}:${t.id}`]?.operational_status || 'available' };
  }

  /** Tables a guest can be seated at: active, on a floor that is not archived, in the PUBLISHED plan. */
  public getTablesByShopId(shopId: string): TableRecord[] {
    const plan = this.getFloorPlan(shopId);
    return plan ? liveTables(plan.published).map(t => this.withState(shopId, t)) : [];
  }

  /** Any published table, archived ones included — old bookings still point at them. */
  public getTable(shopId: string, tableId: string): TableRecord | undefined {
    const t = this.getFloorPlan(shopId)?.published.tables.find(x => x.id === tableId);
    return t && this.withState(shopId, t);
  }

  public updateTable(shopId: string, tableId: string, updates: { operational_status: TableOperationalStatus }): TableRecord | null {
    if (!this.getTable(shopId, tableId)) return null;
    (this.db.table_states ||= {})[`${shopId}:${tableId}`] = { operational_status: updates.operational_status };
    this.saveDatabase();
    return this.getTable(shopId, tableId)!;
  }

  // Shop creation (shop app registration)
  public createShop(shop: CoffeeShop): CoffeeShop {
    this.db.shops.unshift(shop); // no tables: the shop draws its own floor plan
    this.saveDatabase();
    return shop;
  }

  // Booking methods
  public getBookingsByUserId(userId: string): BookingRecord[] {
    return this.db.bookings.filter(b => b.user_id === userId);
  }

  public getBookingsByShopId(shopId: string, date?: string): BookingRecord[] {
    return this.db.bookings.filter(b => b.shop_id === shopId && (!date || b.date === date));
  }

  public getBookingById(id: string): BookingRecord | undefined {
    return this.db.bookings.find(b => b.id === id);
  }

  public getActiveReservations(shopId: string, date: string): BookingRecord[] {
    return this.db.bookings.filter(b => b.shop_id === shopId && b.date === date && isActiveBooking(b.status));
  }

  /** Authoritative clash check. Node handles requests on one thread, so check+insert is atomic. */
  public findConflict(shopId: string, tableId: string, date: string, time: string, durationMin: number, ignoreId?: string) {
    return this.getActiveReservations(shopId, date).find(
      b => b.id !== ignoreId && b.table_id === tableId && slotsOverlap(b.time, time, durationMin)
    );
  }

  public createBooking(booking: BookingRecord): BookingRecord {
    this.db.bookings.unshift(booking);
    this.saveDatabase();
    return booking;
  }

  public updateBooking(id: string, updates: Partial<BookingRecord>): BookingRecord | null {
    const idx = this.db.bookings.findIndex(b => b.id === id);
    if (idx === -1) return null;
    this.db.bookings[idx] = { ...this.db.bookings[idx], ...updates, updated_at: new Date().toISOString() };
    this.saveDatabase();
    return this.db.bookings[idx];
  }

  public setBookingStatus(id: string, status: BookingStatus, by: AccountType | 'system', note?: string): BookingRecord | null {
    const current = this.getBookingById(id);
    if (!current) return null;
    const history = [...(current.status_history || []), { status, at: new Date().toISOString(), by, note }];
    return this.updateBooking(id, { status, status_history: history, ...(by === 'shop' && note ? { shop_note: note } : {}) });
  }

  // Order methods
  public getOrdersByUserId(userId: string): OrderRecord[] {
    return this.db.orders.filter(o => o.user_id === userId);
  }

  public getOrdersByShopId(shopId: string): OrderRecord[] {
    return this.db.orders.filter(o => o.shop_id === shopId);
  }

  public createOrder(order: OrderRecord): OrderRecord {
    this.db.orders.unshift(order);
    this.saveDatabase();
    return order;
  }

  /** Per-shop sequential order number (prefix-0001…): readable at the counter and never repeated. */
  public nextOrderCode(shopId: string, prefix: string): string {
    const codes = new Set(this.db.orders.filter(o => o.shop_id === shopId && o.order_code?.startsWith(prefix)).map(o => o.order_code));
    let n = codes.size + 1;
    while (codes.has(`${prefix}-${String(n).padStart(4, '0')}`)) n++;
    return `${prefix}-${String(n).padStart(4, '0')}`;
  }

  public updateOrderStatus(id: string, status: OrderRecord['status'], by = 'system', reason?: string): OrderRecord | null {
    const idx = this.db.orders.findIndex(o => o.id === id);
    if (idx === -1) return null;
    const prev = this.db.orders[idx];
    prev.status_history = [...(prev.status_history || []), { from: prev.status, to: status, at: new Date().toISOString(), by, reason }];
    this.db.orders[idx].status = status;
    if (status === 'paid') this.db.orders[idx].payment_status = 'paid';
    this.saveDatabase();
    return this.db.orders[idx];
  }

  // Review methods
  public getReviewsByShopId(shopId: string) {
    return this.db.reviews.filter(r => r.shop_id === shopId);
  }

  public addReview(review: Review & { shop_id: string }) {
    this.db.reviews.unshift(review);
    
    // Recalculate shop rating & review count
    const shopReviews = this.getReviewsByShopId(review.shop_id);
    const shop = this.getShopById(review.shop_id);
    if (shop) {
      const avg = shopReviews.reduce((sum, r) => sum + (r.metrics?.accuracy || 5), 0) / (shopReviews.length || 1);
      shop.rating = Number(avg.toFixed(1));
      shop.reviewCount = shopReviews.length;
      shop.reviews = shopReviews;
      this.updateShop(review.shop_id, {
        rating: shop.rating,
        reviewCount: shop.reviewCount,
        reviews: shop.reviews
      });
    }

    this.saveDatabase();
    return review;
  }

  public replyToReview(reviewId: string, replyText: string) {
    const idx = this.db.reviews.findIndex(r => r.id === reviewId);
    if (idx === -1) return null;
    this.db.reviews[idx].shop_reply = replyText;
    this.db.reviews[idx].replied_at = new Date().toISOString();
    this.saveDatabase();
    return this.db.reviews[idx];
  }

  // Favorites
  public getUserFavorites(userId: string): string[] {
    return this.db.favorites.filter(f => f.user_id === userId).map(f => f.shop_id);
  }

  public toggleFavorite(userId: string, shopId: string): { isFavorite: boolean } {
    const idx = this.db.favorites.findIndex(f => f.user_id === userId && f.shop_id === shopId);
    if (idx !== -1) {
      this.db.favorites.splice(idx, 1);
      this.saveDatabase();
      return { isFavorite: false };
    } else {
      this.db.favorites.push({ user_id: userId, shop_id: shopId, created_at: new Date().toISOString() });
      this.saveDatabase();
      return { isFavorite: true };
    }
  }

  // Vouchers
  public getVouchers(shopId?: string): VoucherRecord[] {
    if (shopId) {
      return this.db.vouchers.filter(v => !v.shop_id || v.shop_id === shopId);
    }
    return this.db.vouchers;
  }

  // Notifications
  public getUserNotifications(userId: string) {
    return this.db.notifications.filter(n => n.user_id === userId);
  }

  public markNotificationAsRead(id: string) {
    const notif = this.db.notifications.find(n => n.id === id);
    if (notif) {
      notif.is_read = true;
      this.saveDatabase();
    }
  }
}

/**
 * Upgrades a v1 database (single shared user list with role switching, global tables)
 * to v2 (separate customer / shop accounts, tables per shop, richer booking statuses).
 */
/**
 * Bring a stored database up to SCHEMA_VERSION, in place.
 *
 * Exported so the migration can be tested on its own: an end-to-end run always starts from
 * a freshly seeded database, which is already current, so the upgrade path never executes
 * there — removing a migration step left every suite green.
 */
export function migrateDatabase(data: any): { db: DatabaseSchema; changed: boolean } {
  if (data.schema_version === SCHEMA_VERSION) return { db: data, changed: false };
  // Each step runs only for data older than it. v3 and v4 are destructive (they clear demo
  // data and reset progress), so re-running them on every later schema bump wiped real
  // customers' points, badges and achievements. The later steps only fill what is missing.
  const from = data.schema_version || 1;
  if (from < 2) migrateV1toV2(data);
  // v3: shops start empty — remove pre-filled demo menu, demo order and canned shop replies.
  if (from < 3) {
    data.products = [];
    data.orders = (data.orders || []).filter((o: any) => o.id !== 'ord-1001');
    data.reviews = (data.reviews || []).map((r: any) =>
      typeof r.shop_reply === 'string' && r.shop_reply.startsWith('Cảm ơn bạn đã ghé thăm và gửi đánh giá tuyệt vời')
        ? { ...r, shop_reply: undefined, replied_at: undefined }
        : r
    );
  }
  data.shop_data = data.shop_data || {};
  // v4: achievements are now earned from real activity — clear seeded points/badges so no one
  // keeps fake progress, and let the engine recompute from actual bookings/reviews.
  if (from < 4) {
    data.users = (data.users || []).map((u: any) =>
      u.account_type === 'customer'
        ? { ...u, points: 0, badges: [], achievements: { unlocked: {}, updated_at: new Date().toISOString() }, wallet_vouchers: u.wallet_vouchers || [] }
        : u
    );
  }
  // v5: browsers can be pushed to even when no tab is open.
  data.push_subscriptions = data.push_subscriptions || [];
  // v6: every shop now names the currency it prices in. Existing shops get VND because
  // that is what their stored numbers always were — the old display code read
  // `value.toLocaleString('vi-VN') + 'đ'`. A shop that somehow already carries a code
  // keeps it; a migration must never overwrite a merchant's own setting.
  data.shops = (data.shops || []).map((sh: any) =>
    sh.currency_code ? sh : { ...sh, currency_code: 'VND' }
  );
  // v7: every booking says what was paid to hold the table. Existing bookings all become
  // `free` because that is what they were — no payment provider has ever been wired up, so
  // no booking in any database can have been anything else. A booking that somehow already
  // carries a tier keeps it, for the same reason the currency migration never overwrites.
  data.bookings = (data.bookings || []).map((bk: any) =>
    bk.payment_tier ? bk : { ...bk, payment_tier: 'free' }
  );
  // v8: every shop names the clock its deadlines run on. Until now a single process-wide
  // SHOP_TIMEZONE spoke for every shop, so one outside that zone had its whole day shifted.
  // Existing shops are backfilled from their own coordinates where that is unambiguous, and
  // otherwise get the platform default — which is precisely the behaviour they already had,
  // now labelled `default` so it reads as unverified rather than as a decision. A shop that
  // somehow already carries a zone keeps it, for the same reason the currency migration
  // never overwrites a merchant's own setting.
  data.shops = (data.shops || []).map((sh: any) => {
    if (isValidTimezone(sh?.timezone)) return sh;
    const fromCoords = timezoneFromCoords(sh?.location?.lat, sh?.location?.lng);
    return {
      ...sh,
      timezone: fromCoords || DEFAULT_TIMEZONE,
      timezone_source: fromCoords ? 'coords' : 'default'
    };
  });
  // v9: credit score v3. Every existing customer starts at 100 with a fresh recovery
  // period. One that somehow already carries a score keeps it.
  data.users = (data.users || []).map((u: any) =>
    u.account_type === 'customer' && !u.credit ? { ...u, credit: { ...initialCredit(Date.now()), events: [] } } : u
  );
  // v10: admin is its own account type. An admin that was a shop account becomes an admin
  // account; one that also owns shops is split, so its shops keep their owner and the admin
  // keeps its sign-in (same phone, email and password hash, now on the admin account).
  const users: any[] = [];
  for (const u of data.users || []) {
    if (u.account_type !== 'shop' || !(u.roles || []).includes('admin')) { users.push(u); continue; }
    const adminAccount = { ...u, account_type: 'admin', roles: ['admin'], activeRole: 'admin', owned_shops: [], staff_shops: [] };
    if ((u.owned_shops || []).length) {
      const shopRoles = u.roles.filter((r: string) => r !== 'admin');
      users.push({ ...u, roles: shopRoles.length ? shopRoles : ['shop_owner'], activeRole: shopRoles[0] || 'shop_owner' });
      users.push({ ...adminAccount, id: `${u.id}-admin` });
    } else {
      users.push(adminAccount);
    }
  }
  data.users = users;
  data.admin_audit = data.admin_audit || [];
  data.password_resets = data.password_resets || [];
  // v11: till staff with PINs, and the shop-side audit log.
  data.staff = data.staff || [];
  data.audit_logs = data.audit_logs || [];
  // v12: floor plans. The old per-shop table rows become each shop's published plan (ids kept,
  // so no booking is rewritten); their live state moves to table_states.
  if (from < 12) migrateTablesToFloorPlans(data);
  data.schema_version = SCHEMA_VERSION;
  return { db: data as DatabaseSchema, changed: true };
}

function migrateTablesToFloorPlans(data: any) {
  data.floor_plans = data.floor_plans || {};
  data.table_states = data.table_states || {};
  const rows: any[] = Array.isArray(data.tables) ? data.tables : [];
  for (const shopId of new Set(rows.map(t => String(t.shop_id)))) {
    if (data.floor_plans[shopId]) continue;
    const mine = rows.filter(t => String(t.shop_id) === shopId);
    data.floor_plans[shopId] = { version: 1, published: legacyFloorPlan(mine), published_at: new Date().toISOString(), needs_review: true };
    for (const t of mine) {
      if (t.operational_status && t.operational_status !== 'available') {
        data.table_states[`${shopId}:${t.id}`] = { operational_status: t.operational_status };
      }
    }
  }
  const orphans = (data.bookings || []).filter((b: any) =>
    b.table_id && !data.floor_plans[b.shop_id]?.published.tables.some((t: any) => t.id === b.table_id));
  if (orphans.length) console.warn(`[db] v12: ${orphans.length} booking(s) point at a table that does not exist:`, orphans.map((b: any) => b.id).join(', '));
  delete data.tables;
}

function migrateV1toV2(data: any) {
  const LEGACY_FAKE_HASH = '$2a$10$wN9iGz0a7Nf6P3fM9E';
  const demoHash = bcrypt.hashSync(DEMO_PASSWORD, 10);

  data.users = (data.users || []).map((u: any) => {
    const isShop = u.account_type
      ? u.account_type === 'shop'
      : u.activeRole === 'shop_owner' || u.activeRole === 'admin' || u.activeRole === 'shop_staff';
    return {
      ...u,
      account_type: isShop ? 'shop' : 'customer',
      roles: isShop ? u.roles.filter((r: string) => r !== 'customer') : ['customer'],
      owned_shops: isShop ? u.owned_shops || [] : [],
      // v1 shipped placeholder hashes that only worked through a password bypass.
      password_hash: String(u.password_hash || '').startsWith(LEGACY_FAKE_HASH) ? demoHash : u.password_hash
    };
  });

  data.shops = (data.shops || []).map((s: any) => ({
    ...s,
    isPartner: s.isPartner ?? true,
    ownerId: s.ownerId ?? data.users.find((u: any) => u.account_type === 'shop' && (u.owned_shops || []).includes(s.id))?.id,
    bookingSettings: s.bookingSettings || { autoConfirm: false, slotDurationMin: DEFAULT_SLOT_DURATION_MIN, acceptingBookings: true }
  }));

  // v1 had one global table list reused by every shop; give every shop its own copy (v12 converts it).
  data.tables = data.shops.flatMap((s: any) => LEGACY_TABLES.map(t => ({ ...t, shop_id: s.id })));

  const toIso = (d: string) => {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d || '');
    return m ? `${m[3]}-${m[2]}-${m[1]}` : d;
  };
  data.bookings = (data.bookings || []).map((b: any) => ({
    ...b,
    date: toIso(b.date),
    status: b.status === 'upcoming' ? 'confirmed' : b.status
  }));

}

export const db = new DatabaseManager();
