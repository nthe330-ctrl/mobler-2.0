import type { CurrencyCode } from './currency';
import type { TimezoneSource } from './timezone';
export type Mood = 'Làm việc / Học bài' | 'Hẹn hò' | 'Chụp ảnh / Check-in' | 'Tụ tập nhóm' | 'Thư giãn / Chill';

export type Amenity = 
  | 'Wi-Fi' 
  | 'Chỗ sạc' 
  | 'WC' 
  | 'Parking' 
  | 'Indoor' 
  | 'Outdoor' 
  | 'Private' 
  | 'Shared' 
  | 'Table Service' 
  | 'Self Service';

export type ShopStyle = 
  | 'Cozy Modern' 
  | 'Futuristic' 
  | 'Retro' 
  | 'Vintage' 
  | 'Cute' 
  | 'Minimalist' 
  | 'Industrial' 
  | 'Nature' 
  | 'Artistic';

export type SpecialModel = 
  | 'Cat Café' 
  | 'Dog Café' 
  | 'Board Game Café' 
  | 'Workshop Café' 
  | 'Console Gaming Café' 
  | 'Book Café' 
  | 'Plant Café' 
  | 'Ceramic Café' 
  | 'Vinyl Café' 
  | 'Fashion Café' 
  | 'Art Toy Café' 
  | 'Anime Café' 
  | 'VR Café' 
  | 'Immersive Café' 
  | 'Car Workshop Café' 
  | 'Moto Workshop Café';

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  price: number;
  image: string;
  category: string;
  isBogoEligible?: boolean;
}

export interface Review {
  id: string;
  userId: string;
  userName: string;
  userAvatar: string;
  userSystemBadge: string;
  date: string;
  images: string[];
  content: string;
  /** Derived from liked_by; kept in step for clients that only read the count. */
  likes: number;
  /** Derived from comment_list, same reason. */
  comments: number;
  /** Ids of the customers who liked this. The counter alone could not be un-liked. */
  liked_by?: string[];
  comment_list?: ReviewComment[];
  /** Set per viewer by the API; never stored. */
  likedByMe?: boolean;
  created_at?: string;
  metrics: {
    noise: number; // 1-5 (quiet to noisy or vice versa, let's say 5 is best)
    seating: number;
    accuracy: number;
  };
}

export interface ReviewComment {
  id: string;
  userId: string;
  userName: string;
  userAvatar: string;
  content: string;
  created_at: string;
}

export interface AiGeneratedAmenity {
  name: string;
  icon: string;
  available: boolean;
  detail: string;
  claimedByShop?: string; // Information claimed/provided by the coffee shop
  customerFeedback?: string; // Evidence & sentiment extracted from customer reviews
  verificationStatus?: 'verified' | 'conflict' | 'partial' | 'unverified'; // Cross-examination outcome
  conflictNote?: string; // Specific discrepancy explanation if conflict detected
  confidenceScore?: number; // 0-100%
}

export interface AiGeneratedReview {
  id: string;
  author: string;
  rating: number;
  time: string;
  comment: string;
  highlightTag?: string;
}


export interface ReviewIntelligence {
  dataset: {
    totalReviewsKnown: number;
    reviewsAccessible: number;
    reviewsAnalyzed: number;
    totalReviewsAvailable?: number;
  };
  overallSentiment: {
    positive: number;
    neutral: number;
    negative: number;
    mixed: number;
  };
  topPositiveTopics: string[];
  topNegativeTopics: string[];
  topicAnalysis: {
    topic: string;
    positive: number;
    negative: number;
    trend: "IMPROVING" | "DECLINING" | "STABLE" | "INSUFFICIENT_DATA";
  }[];
  improvementSignals: {
    topic: string;
    historicalNegativeRate: number;
    recentNegativeRate: number;
    trend: "IMPROVING" | "STABLE" | "DECLINING" | "INSUFFICIENT_DATA";
    confidence: number;
    evidenceReviewIds: string[];
    description: string;
  }[];
  historicalIssues: string[];
  currentIssues: string[];
  limitations: string[];
  aiSummary?: string;
}

export interface AiShopIntel {
  _lang?: string;
  summary: string;
  vibe: string;
  bestFor: string[];
  signatureDrinks: {
    name: string;
    price: number;
    reason: string;
  }[];
  googleMapsData: {
    placeId: string;
    googleRating: number;
    totalReviews: number;
    fullAddress: string;
    formattedPhone?: string;
    priceLevel: string;
    parkingInfo: string;
    hoursSummary: string;
    googleMapsUrl: string;
    coordinates?: { lat: number; lng: number };
  };
  workAndTech: {
    wifiSpeed: string;
    outletsAvailability: string;
    idealQuietHours: string;
    peakHours: string;
    seatComfort: string;
  };
  aiReviewSynthesis: {
    pros: string[];
    tips: string;
  };
  aiGeneratedAmenities?: AiGeneratedAmenity[];
  reviewIntelligence?: ReviewIntelligence;
  aiGeneratedReviews?: AiGeneratedReview[];
  extractedAt?: string;
}

export interface CoffeeShop {
  id: string;
  name: string;
  address: string;
  distance: string;
  rating: number;
  reviewCount: number;
  coverImage: string;
  images: string[];
  openingHours?: { day: string; time: string }[];
  moods: Mood[];
  tags: string[];
  amenities: Amenity[];
  styles: ShopStyle[];
  specialModels: SpecialModel[];
  primaryStyle?: ShopStyle;
  primaryModel?: SpecialModel;
  reviews: Review[];
  location?: { lat: number; lng: number };
  placeId?: string;
  googleMapsUrl?: string;
  isGoogleVerified?: boolean;
  phoneNumber?: string;
  website?: string;
  aiIntel?: AiShopIntel;
  /** True when the shop has an account on the Mobler shop app and accepts live bookings. */
  isPartner?: boolean;
  /** Legacy optional fields some views read. */
  slug?: string;
  district?: string;
  ownerId?: string;
  description?: string;
  /**
   * ISO 4217 code the shop prices in. Absent on shops created before the setting existed;
   * `toCurrencyCode()` reads those as VND, which is what their numbers always meant.
   * Changing this NEVER converts a stored amount — see shared/currency.ts.
   */
  currency_code?: CurrencyCode;
  /**
   * IANA zone the shop's own clock runs on, e.g. `Asia/Taipei`. Every booking deadline is
   * computed in this zone, so a wrong value moves the shop's whole day. Absent on shops
   * created before the setting existed; those read as the deployment's `SHOP_TIMEZONE`,
   * which is exactly how they already behaved.
   */
  timezone?: string;
  /**
   * Where `timezone` came from: set by the shop, derived from its coordinates, guessed from
   * the IP that registered it, or the platform default. Stored so a guess can be shown as a
   * guess and corrected — an unmarked guess is how a wrong clock stays invisible.
   */
  timezone_source?: TimezoneSource;
  /**
   * The address as the shop actually picked it, beside the single `address` line it composes.
   *
   * `address` stays the thing every screen renders, so nothing reading it has to change.
   * These parts exist because a free-text line cannot be searched, filtered or compared, and
   * because the coordinates used to depend entirely on the shop pressing "use my location" —
   * a shop that declined stayed invisible to customers for ever.
   *
   * Level 2 is NOT a district everywhere: Vietnam abolished quận/huyện on 1 July 2025, so it
   * is phường/xã there and 區 in Taiwan. The ids belong to the shared division data, never to
   * free text — see backend/server/geo.ts.
   */
  address_country?: string;
  address_level1_id?: string;
  address_level1_name?: string;
  address_level2_id?: string;
  address_level2_name?: string;
  /** House number, street — whatever no list can hold. Typed by the shop. */
  address_detail?: string;
  /** Where `location` came from, so a geocoder's guess can be shown as a guess. */
  location_source?: 'geocode' | 'device' | 'manual';
  bookingSettings?: {
    /** Confirm new bookings automatically instead of waiting for staff. */
    autoConfirm: boolean;
    /** How long one booking holds a table, in minutes. */
    slotDurationMin: number;
    /** Whether the shop is currently accepting online bookings. */
    acceptingBookings: boolean;
    /** Minutes the shop holds a table past the agreed time before releasing it. */
    noShowGraceMin?: number;
  };
}

export interface Table {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  seats: number;
  type: 'round' | 'rect' | 'sofa';
  status: 'empty' | 'full';
  photo: string;
}
