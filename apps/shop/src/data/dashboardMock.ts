import { Table, Order, MenuItem, Voucher, CustomerReviewItem, StoreProfile, Customer, Review, ShopInfo } from '../types/dashboard';

export const mockTables: Table[] = [
  {
    id: 't1',
    name: 'Bàn 1',
    seats: 2,
    status: 'occupied',
    historyByHour: {
      '08:00': 'available',
      '10:00': 'occupied',
      '12:00': 'occupied',
      '14:00': 'available',
      '16:00': 'occupied',
      '18:00': 'occupied'
    },
    futureReservations: [
      {
        id: 'res-t1-1',
        timeSlot: '20:00 - 21:30',
        customerName: 'Trần Thị B',
        customerPhone: '0908 123 456',
        seats: 2,
        note: 'Bàn cạnh cửa sổ lãng mạn',
        status: 'confirmed'
      }
    ]
  },
  {
    id: 't2',
    name: 'Bàn 2',
    seats: 4,
    status: 'occupied',
    historyByHour: {
      '08:00': 'occupied',
      '10:00': 'available',
      '12:00': 'occupied',
      '14:00': 'occupied',
      '16:00': 'available',
      '18:00': 'occupied'
    },
    futureReservations: [
      {
        id: 'res-t2-1',
        timeSlot: '19:30 - 21:00',
        customerName: 'Lê Hoàng C',
        customerPhone: '0912 345 678',
        seats: 4,
        note: 'Tiếp khách đối tác',
        status: 'confirmed'
      }
    ]
  },
  {
    id: 't3',
    name: 'Bàn 3',
    seats: 2,
    status: 'reserved',
    reservationTime: '19:00',
    historyByHour: {
      '08:00': 'available',
      '10:00': 'available',
      '12:00': 'occupied',
      '14:00': 'available',
      '16:00': 'available',
      '18:00': 'reserved'
    },
    futureReservations: [
      {
        id: 'res-t3-1',
        timeSlot: '19:00 - 20:30',
        customerName: 'Hoàng Minh G',
        customerPhone: '0978 999 111',
        seats: 2,
        note: 'Khách hẹn sinh nhật',
        status: 'confirmed'
      }
    ]
  },
  {
    id: 't4',
    name: 'Bàn 4',
    seats: 4,
    status: 'available',
    historyByHour: {
      '08:00': 'available',
      '10:00': 'occupied',
      '12:00': 'occupied',
      '14:00': 'occupied',
      '16:00': 'available',
      '18:00': 'available'
    },
    futureReservations: [
      {
        id: 'res-t4-1',
        timeSlot: '20:30 - 22:00',
        customerName: 'Vũ Quốc K',
        customerPhone: '0933 222 111',
        seats: 4,
        note: 'Tụ tập nhóm bạn',
        status: 'confirmed'
      }
    ]
  },
  {
    id: 't5',
    name: 'Bàn 5',
    seats: 6,
    status: 'occupied',
    historyByHour: {
      '08:00': 'occupied',
      '10:00': 'occupied',
      '12:00': 'occupied',
      '14:00': 'occupied',
      '16:00': 'occupied',
      '18:00': 'occupied'
    },
    futureReservations: [
      {
        id: 'res-t5-1',
        timeSlot: '20:00 - 22:00',
        customerName: 'Khách Vip F',
        customerPhone: '0909 888 777',
        seats: 6,
        note: 'Bàn họp nhóm lớn, cần ổ cắm sạc',
        status: 'confirmed'
      }
    ]
  },
  {
    id: 't6',
    name: 'Bàn 6',
    seats: 2,
    status: 'available',
    historyByHour: {
      '08:00': 'available',
      '10:00': 'available',
      '12:00': 'available',
      '14:00': 'occupied',
      '16:00': 'available',
      '18:00': 'available'
    },
    futureReservations: []
  },
  {
    id: 't7',
    name: 'Bàn 7',
    seats: 4,
    status: 'available',
    historyByHour: {
      '08:00': 'available',
      '10:00': 'available',
      '12:00': 'occupied',
      '14:00': 'available',
      '16:00': 'occupied',
      '18:00': 'available'
    },
    futureReservations: []
  },
  {
    id: 't8',
    name: 'Bàn 8',
    seats: 2,
    status: 'broken',
    historyByHour: {
      '08:00': 'broken',
      '10:00': 'broken',
      '12:00': 'broken',
      '14:00': 'broken',
      '16:00': 'broken',
      '18:00': 'broken'
    },
    futureReservations: []
  }
];

export const mockOrders: Order[] = [
  {
    id: 'ord-101',
    orderCode: 'ĐH001',
    tableId: 't1',
    tableName: 'Bàn 1',
    bookerName: 'Nguyễn Văn A',
    bookerAvatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&q=80',
    bookerMilestone: 'Huyền Thoại (VIP)',
    time: '18:15',
    checkInTime: '18:10',
    status: 'preparing',
    total: 185000,
    items: [
      { menuItemId: 'm1', name: 'Cà phê Sữa Đá', quantity: 2, price: 35000, image: 'https://images.unsplash.com/photo-1610889556528-9a770e32642f?w=600&q=80' },
      { menuItemId: 'm2', name: 'Bánh Sừng Bò Croissant', quantity: 2, price: 30000, image: 'https://images.unsplash.com/photo-1555507036-ab1f4038808a?w=600&q=80' },
      { menuItemId: 'm3', name: 'Cold Brew Đậm Vị', quantity: 1, price: 55000, image: 'https://images.unsplash.com/photo-1461023058943-07cb1ce8db15?w=600&q=80' }
    ],
    note: 'Ít đường cho ly Cold Brew'
  },
  {
    id: 'ord-102',
    orderCode: 'ĐH010',
    tableId: 't2',
    tableName: 'Bàn 2',
    bookerName: 'Lê Hoàng C',
    bookerAvatar: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=150&q=80',
    bookerMilestone: 'Huyền Thoại (VIP)',
    time: '18:25',
    checkInTime: '18:20',
    status: 'served',
    total: 630000,
    items: [
      { menuItemId: 'm3', name: 'Cold Brew Đậm Vị', quantity: 6, price: 55000, image: 'https://images.unsplash.com/photo-1461023058943-07cb1ce8db15?w=600&q=80' },
      { menuItemId: 'm2', name: 'Bánh Sừng Bò Croissant', quantity: 4, price: 30000, image: 'https://images.unsplash.com/photo-1555507036-ab1f4038808a?w=600&q=80' },
      { menuItemId: 'm4', name: 'Trà Đào Cam Sả', quantity: 4, price: 45000, image: 'https://images.unsplash.com/photo-1556679343-c7306c1976bc?w=600&q=80' }
    ],
    note: 'Lấy thêm 2 ly nước lọc'
  },
  {
    id: 'ord-103',
    orderCode: 'ĐH020',
    tableId: 't5',
    tableName: 'Bàn 5',
    bookerName: 'Khách Vip F',
    bookerAvatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&q=80',
    bookerMilestone: 'Huyền Thoại (VIP)',
    time: '18:00',
    checkInTime: '17:55',
    status: 'served',
    total: 830000,
    items: [
      { menuItemId: 'm3', name: 'Cold Brew Đậm Vị', quantity: 8, price: 55000, image: 'https://images.unsplash.com/photo-1461023058943-07cb1ce8db15?w=600&q=80' },
      { menuItemId: 'm2', name: 'Bánh Sừng Bò Croissant', quantity: 6, price: 30000, image: 'https://images.unsplash.com/photo-1555507036-ab1f4038808a?w=600&q=80' },
      { menuItemId: 'm1', name: 'Cà phê Sữa Đá', quantity: 6, price: 35000, image: 'https://images.unsplash.com/photo-1610889556528-9a770e32642f?w=600&q=80' }
    ],
    note: 'Khách yêu cầu hóa đơn đỏ'
  }
];

export const mockMenu: MenuItem[] = [
  {
    id: 'm1',
    name: 'Cà phê Sữa Đá Truyền Thống',
    price: 35000,
    stock: 80,
    category: 'Cà phê',
    isAvailable: true,
    image: 'https://images.unsplash.com/photo-1610889556528-9a770e32642f?w=600&q=80',
    description: 'Hạt cà phê Robusta Buôn Ma Thuột đậm đà kết hợp sữa đặc ngọt béo sánh mịn chuẩn vị Sài Gòn.',
    allowSizeCustomization: true,
    sizeOptions: [
      { id: 'sz-s1', sizeCode: 'S', name: 'Size S (Nhỏ - 350ml)', price: 35000 },
      { id: 'sz-m1', sizeCode: 'M', name: 'Size M (Vừa - 500ml)', price: 42000, isDefault: true },
      { id: 'sz-l1', sizeCode: 'L', name: 'Size L (Lớn - 700ml)', price: 49000 }
    ],
    defaultSize: 'M',
    allowSugarCustomization: true,
    sugarOptions: ['0% (Không đường)', '30% (Ít ngọt)', '50% (Ngọt vừa)', '70% (Chuẩn)', '100% (Đậm vị)'],
    defaultSugar: '70% (Chuẩn)',
    allowIceCustomization: true,
    iceOptions: ['Nóng / Không đá (0%)', 'Ít đá (30%)', 'Vừa đá (50%)', 'Đá chuẩn (70%)', 'Đầy đá (100%)'],
    defaultIce: 'Đá chuẩn (70%)',
    tags: ['Best Seller', 'Signature']
  },
  {
    id: 'm2',
    name: 'Bánh Croissant Bơ Pháp',
    price: 30000,
    stock: 45,
    category: 'Bánh ngọt & Ăn kèm',
    isAvailable: true,
    image: 'https://images.unsplash.com/photo-1555507036-ab1f4038808a?w=600&q=80',
    description: 'Bánh sừng bò ngàn lớp nướng vàng ruộm, thơm lừng bơ Pháp cao cấp, giòn tan bên ngoài, mềm xốp bên trong.',
    allowSizeCustomization: true,
    sizeOptions: [
      { id: 'sz-b1', sizeCode: '1 cái', name: 'Cái lẻ (1 phần)', price: 30000, isDefault: true },
      { id: 'sz-b2', sizeCode: 'Set 2', name: 'Set đôi (2 cái - Tiết kiệm)', price: 54000 }
    ],
    defaultSize: '1 cái',
    allowSugarCustomization: false,
    allowIceCustomization: false,
    tags: ['Mới', 'Hot']
  },
  {
    id: 'm3',
    name: 'Cold Brew Đậm Vị Ủ Lạnh 24H',
    price: 55000,
    stock: 30,
    category: 'Cà phê',
    isAvailable: true,
    image: 'https://images.unsplash.com/photo-1461023058943-07cb1ce8db15?w=600&q=80',
    description: 'Arabica Cầu Đất ủ lạnh suốt 24 giờ mang lại hương vị êm dịu, hậu vị ngọt thanh, thoang thoảng mùi chocolate đen.',
    allowSizeCustomization: true,
    sizeOptions: [
      { id: 'sz-cb1', sizeCode: 'Ly', name: 'Ly Uống Tại Chỗ (350ml)', price: 55000, isDefault: true },
      { id: 'sz-cb2', sizeCode: 'Chai', name: 'Chai Thủy Tinh (500ml)', price: 75000 }
    ],
    defaultSize: 'Ly',
    allowSugarCustomization: true,
    sugarOptions: ['0% (Không đường)', '30% (Ít ngọt)', '50% (Ngọt vừa)'],
    defaultSugar: '0% (Không đường)',
    allowIceCustomization: true,
    iceOptions: ['Không đá', 'Đá riêng', 'Đầy đá'],
    defaultIce: 'Đá riêng',
    tags: ['Signature', 'Healthy']
  },
  {
    id: 'm4',
    name: 'Trà Đào Cam Sả Tươi Mát',
    price: 45000,
    stock: 60,
    category: 'Trà & Trà sữa',
    isAvailable: true,
    image: 'https://images.unsplash.com/photo-1556679343-c7306c1976bc?w=600&q=80',
    description: 'Vị trà thanh mát hòa quyện cùng đào miếng giòn ngọt, cam vàng mọng nước và hương sả thoang thoảng dễ chịu.',
    allowSizeCustomization: true,
    sizeOptions: [
      { id: 'sz-t1', sizeCode: 'M', name: 'Size M (Vừa - 500ml)', price: 45000, isDefault: true },
      { id: 'sz-t2', sizeCode: 'L', name: 'Size L (Lớn - 700ml)', price: 53000 }
    ],
    defaultSize: 'M',
    allowSugarCustomization: true,
    sugarOptions: ['30% (Ít ngọt)', '50% (Ngọt vừa)', '70% (Chuẩn)', '100% (Đậm vị)'],
    defaultSugar: '70% (Chuẩn)',
    allowIceCustomization: true,
    iceOptions: ['Ít đá', 'Vừa đá', 'Đá chuẩn (70%)'],
    defaultIce: 'Đá chuẩn (70%)',
    tags: ['Best Seller']
  },
  {
    id: 'm5',
    name: 'Bạc Xỉu Sài Gòn 3 Tầng',
    price: 38000,
    stock: 50,
    category: 'Cà phê',
    isAvailable: true,
    image: 'https://images.unsplash.com/photo-1578314675249-a6910f80cc4e?w=600&q=80',
    description: 'Sự kết hợp tinh tế giữa sữa tươi thanh trùng, sữa đặc và lớp cà phê nguyên chất tạo nên 3 tầng màu bắt mắt.',
    allowSizeCustomization: true,
    sizeOptions: [
      { id: 'sz-bx1', sizeCode: 'S', name: 'Size S (Nhỏ - 350ml)', price: 38000 },
      { id: 'sz-bx2', sizeCode: 'M', name: 'Size M (Vừa - 500ml)', price: 45000, isDefault: true }
    ],
    defaultSize: 'M',
    allowSugarCustomization: true,
    sugarOptions: ['30% (Ít ngọt)', '50% (Ngọt vừa)', '70% (Chuẩn)'],
    defaultSugar: '70% (Chuẩn)',
    allowIceCustomization: true,
    iceOptions: ['Nóng', 'Ít đá', 'Đá chuẩn (70%)'],
    defaultIce: 'Đá chuẩn (70%)',
    tags: ['Truyền thống']
  },
  {
    id: 'm6',
    name: 'Nước Ép Dưa Hấu Nguyên Chất',
    price: 45000,
    stock: 35,
    category: 'Nước ép & Sinh tố',
    isAvailable: true,
    image: 'https://images.unsplash.com/photo-1589733955941-5eeaf752f6dd?w=600&q=80',
    description: 'Dưa hấu đỏ tươi ép nguyên chất 100%, không thêm đường hóa học, thanh nhiệt mát lành.',
    allowSizeCustomization: false,
    allowSugarCustomization: true,
    sugarOptions: ['0% (Không đường)', '30% (Ít ngọt)', '50% (Ngọt vừa)'],
    defaultSugar: '0% (Không đường)',
    allowIceCustomization: true,
    iceOptions: ['Không đá', 'Ít đá', 'Đầy đá'],
    defaultIce: 'Ít đá',
    tags: ['Healthy']
  }
];

export const mockVouchers: Voucher[] = [
  {
    id: 'vc-1',
    code: 'CHAOBANMOI',
    title: 'Giảm 25% Đơn Đầu Tiên Cho Khách Mới',
    description: 'Ưu đãi chào đón thành viên mới trải nghiệm menu đồ uống và không gian quán.',
    discountType: 'percent',
    discountValue: 25,
    maxDiscountAmount: 40000,
    minOrderValue: 50000,
    targetAudience: 'new_customers',
    applyToAllCustomers: false,
    targetAudiences: ['new_customers'],
    startDate: '2026-09-01',
    endDate: '2026-10-31',
    usageLimit: 500,
    usedCount: 142,
    perCustomerLimit: 1,
    status: 'active',
    bannerImage: 'https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?w=600&q=80',
    tags: ['Khách Mới', 'Hot']
  },
  {
    id: 'vc-2',
    code: 'CHILLALL',
    title: 'Giảm 20.000đ Toàn Bộ Khách Hàng (Kể Cả Khách Mới Đến)',
    description: 'Áp dụng cho toàn bộ khách hàng ghé quán, không giới hạn nhóm phân loại.',
    discountType: 'fixed',
    discountValue: 20000,
    minOrderValue: 80000,
    targetAudience: 'all',
    applyToAllCustomers: true,
    targetAudiences: ['new_customers', 'regular', 'vip_members', 'top_spenders'],
    startDate: '2026-09-01',
    endDate: '2026-09-30',
    usageLimit: 300,
    usedCount: 188,
    perCustomerLimit: 1,
    status: 'active',
    bannerImage: 'https://images.unsplash.com/photo-1554118811-1e0d58224f24?w=600&q=80',
    tags: ['Toàn Bộ Khách', 'Best Seller']
  },
  {
    id: 'vc-3',
    code: 'VIPSPECIAL',
    title: 'Đặc Quyền VIP & Top Chi Tiêu - Giảm 50.000đ',
    description: 'Tri ân khách hàng thân thiết có đóng góp lớn và thành viên VIP gắn bó lâu năm.',
    discountType: 'fixed',
    discountValue: 50000,
    minOrderValue: 150000,
    targetAudience: 'vip_members',
    applyToAllCustomers: false,
    targetAudiences: ['vip_members', 'top_spenders'],
    startDate: '2026-09-01',
    endDate: '2026-12-31',
    usageLimit: 100,
    usedCount: 46,
    perCustomerLimit: 2,
    status: 'active',
    bannerImage: 'https://images.unsplash.com/photo-1558857563-b37cf5c911b3?w=600&q=80',
    tags: ['VIP', 'Top Chi Tiêu']
  },
  {
    id: 'vc-4',
    code: 'REGULARPASS',
    title: 'Đồng Giá 29.000đ Cà Phê Cho Khách Quen (Thám Hiểm Gia)',
    description: 'Dành tặng cho nhóm khách hàng ghé thăm thường xuyên từ 4 đến 9 lần.',
    discountType: 'same_price',
    discountValue: 29000,
    minOrderValue: 35000,
    targetAudience: 'regular',
    applyToAllCustomers: false,
    targetAudiences: ['regular'],
    startDate: '2026-09-05',
    endDate: '2026-10-15',
    usageLimit: 200,
    usedCount: 65,
    perCustomerLimit: 3,
    status: 'active',
    bannerImage: 'https://images.unsplash.com/photo-1556679343-c7306c1976bc?w=600&q=80',
    tags: ['Khách Quen', 'Đồng Giá']
  }
];

export const mockCustomers: Customer[] = [
  {
    id: 'cus-1',
    name: 'Nguyễn Văn A',
    phone: '0901 234 567',
    email: 'nguyenvana@gmail.com',
    avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&q=80',
    visitCount: 28,
    totalSpent: 1850000,
    points: 185,
    favoriteItems: ['Cà phê Sữa Đá', 'Bánh Croissant Bơ'],
    joinDate: '12/01/2026',
    lastVisit: 'Hôm nay (18:40)'
  },
  {
    id: 'cus-2',
    name: 'Trần Thị B',
    phone: '0908 123 456',
    email: 'tranthib@gmail.com',
    avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150&q=80',
    visitCount: 12,
    totalSpent: 920000,
    points: 92,
    favoriteItems: ['Trà Đào Cam Sả', 'Bạc Xỉu Nghệ Thuật'],
    joinDate: '28/01/2026',
    lastVisit: 'Hôm nay (20:00)'
  },
  {
    id: 'cus-3',
    name: 'Lê Hoàng C',
    phone: '0912 345 678',
    email: 'lehoangc@gmail.com',
    avatar: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=150&q=80',
    visitCount: 8,
    totalSpent: 640000,
    points: 64,
    favoriteItems: ['Cold Brew Đậm Vị', 'Espresso'],
    joinDate: '05/02/2026',
    lastVisit: 'Hôm nay (19:30)'
  },
  {
    id: 'cus-4',
    name: 'Phạm Thu D',
    phone: '0988 777 666',
    email: 'thudpham@gmail.com',
    avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&q=80',
    visitCount: 2,
    totalSpent: 110000,
    points: 11,
    favoriteItems: ['Matcha Latte Đá'],
    joinDate: '15/02/2026',
    lastVisit: 'Hôm qua'
  },
  {
    id: 'cus-5',
    name: 'Khách Vip F',
    phone: '0909 888 777',
    email: 'vip.guest@company.vn',
    avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&q=80',
    visitCount: 35,
    totalSpent: 3420000,
    points: 342,
    favoriteItems: ['Cold Brew Đậm Vị', 'Bánh Tiramisu', 'Set Cà Phê Gia Đình'],
    joinDate: '01/01/2026',
    lastVisit: 'Hôm nay (20:00)'
  },
  {
    id: 'cus-6',
    name: 'Hoàng Minh G',
    phone: '0978 999 111',
    email: 'hoangminhg@gmail.com',
    avatar: 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=150&q=80',
    visitCount: 5,
    totalSpent: 620000,
    points: 62,
    favoriteItems: ['Trà Đào Cam Sả'],
    joinDate: '10/02/2026',
    lastVisit: '3 ngày trước'
  },
  {
    id: 'cus-7',
    name: 'Đặng Thùy H',
    phone: '0933 444 555',
    email: 'thuyh.dang@gmail.com',
    avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&q=80',
    visitCount: 2,
    totalSpent: 445000,
    points: 44,
    favoriteItems: ['Bạc Xỉu Kem Trứng', 'Croissant Bơ'],
    joinDate: '18/02/2026',
    lastVisit: '5 ngày trước'
  }
];

export const mockCustomerReviews: CustomerReviewItem[] = [
  {
    id: 'cr-1',
    author: 'Nguyễn Văn A',
    avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&q=80',
    time: '3 giờ trước',
    rating: 5,
    content: 'Quán có không gian rất chill, Cold Brew vị êm và đậm đà đúng gu của mình. Nhân viên phục vụ rất chu đáo!',
    image: 'https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?w=600&q=80',
    likes: 24,
    orderInfo: 'Đơn ĐH001 • Bàn 1 • Cold Brew + Bánh Croissant',
    achievement: 'Huyền Thoại',
    comments: [
      { id: 'cc-1', user: 'The Workshop Coffee', avatar: 'https://images.unsplash.com/photo-1554118811-1e0d58224f24?w=100&q=80', text: 'Cảm ơn anh A đã ủng hộ quán ạ! Chúc anh một ngày làm việc thật nhiều năng lượng!' }
    ]
  },
  {
    id: 'cr-2',
    author: 'Trần Thị B',
    avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150&q=80',
    time: 'Hôm qua lúc 19:40',
    rating: 5,
    content: 'Trà Đào Cam Sả ở đây ngon xuất sắc, đào miếng giòn sần sật. Bàn cạnh cửa sổ ngắm đường phố buổi chiều rất thơ mộng.',
    image: 'https://images.unsplash.com/photo-1556679343-c7306c1976bc?w=600&q=80',
    likes: 18,
    orderInfo: 'Đơn ĐH002 • Bàn 1 • Trà Đào Cam Sả',
    achievement: 'Thám Hiểm Gia',
    comments: []
  },
  {
    id: 'cr-3',
    author: 'Lê Hoàng C',
    avatar: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=150&q=80',
    time: '2 ngày trước',
    rating: 5,
    content: 'Thường xuyên ghé quán để tiếp khách đối tác. Không gian tầng 2 yên tĩnh, có ổ cắm sạc đầy đủ, nhạc nền nhẹ nhàng.',
    image: 'https://images.unsplash.com/photo-1497935586351-b67a49e012bf?w=800&q=80',
    likes: 35,
    orderInfo: 'Đơn ĐH010 • Bàn 2 • Cold Brew + Trà Đào',
    achievement: 'Huyền Thoại',
    comments: [
      { id: 'cc-2', user: 'The Workshop Coffee', avatar: 'https://images.unsplash.com/photo-1554118811-1e0d58224f24?w=100&q=80', text: 'Rất hân hạnh được phục vụ anh C và quý đối tác ạ!' }
    ]
  }
];

export const getCustomerReviewsByName = (name: string): CustomerReviewItem[] => {
  const found = mockCustomerReviews.filter(r => r.author === name);
  if (found.length > 0) return found;
  return [
    {
      id: `cr-gen-${Date.now()}`,
      author: name,
      avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&q=80',
      time: '3 ngày trước',
      rating: 5,
      content: `Trải nghiệm tại quán rất tuyệt vời! Cà phê thơm ngon, không gian ấm cúng và sạch sẽ. Chắc chắn sẽ quay lại nhiều lần.`,
      likes: 12,
      orderInfo: 'Cà phê Sữa Đá + Bánh Croissant',
      achievement: 'Khách Quen',
      comments: [
        { id: `cm-gen-1`, user: 'The Workshop Coffee', avatar: 'https://images.unsplash.com/photo-1554118811-1e0d58224f24?w=100&q=80', text: `Cảm ơn ${name} đã dành tình cảm cho quán ạ!` }
      ]
    }
  ];
};

export const revenueData = [
  { name: 'T2', total: 1450000 },
  { name: 'T3', total: 1620000 },
  { name: 'T4', total: 1580000 },
  { name: 'T5', total: 1890000 },
  { name: 'T6', total: 2150000 },
  { name: 'T7', total: 2680000 },
  { name: 'CN', total: 2420000 }
];

export const searchSourceData = [
  { name: 'Mobler Explorer', value: 68 },
  { name: 'Google Maps & Khác', value: 32 }
];

export const mockProfile: StoreProfile = {
  name: 'The Workshop Coffee',
  address: '27 Ngô Đức Kế, Bến Nghé, Quận 1, TP. Hồ Chí Minh',
  description: 'Không gian cà phê specialty đậm chất mộc mạc, yên tĩnh giữa lòng Sài Gòn. Phù hợp làm việc, gặp gỡ đối tác và thưởng thức cold brew đặc sản.',
  characteristics: ['Yên tĩnh', 'Làm việc', 'Specialty Coffee', 'Chỗ sạc đầy đủ', 'Máy lạnh', 'View phố'],
  images: [
    'https://images.unsplash.com/photo-1554118811-1e0d58224f24?w=600&q=80',
    'https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?w=600&q=80',
    'https://images.unsplash.com/photo-1497935586351-b67a49e012bf?w=600&q=80',
    'https://images.unsplash.com/photo-1509042239860-f550ce710b93?w=600&q=80'
  ]
};

export const mockShopInfo: ShopInfo = {
  id: 'shop-1',
  name: 'The Workshop Coffee',
  address: '27 Ngô Đức Kế, Bến Nghé, Quận 1, TP. Hồ Chí Minh',
  phone: '028 3824 6801',
  openTime: '07:00',
  closeTime: '22:30',
  rating: 4.9,
  reviewCount: 148,
  bannerImage: 'https://images.unsplash.com/photo-1554118811-1e0d58224f24?w=600&q=80',
  description: 'Không gian specialty coffee nguyên bản, kết nối những tâm hồn yêu hạt cà phê thủ công.',
  amenities: ['Wifi tốc độ cao', 'Bãi đỗ xe máy & ô tô', 'Thanh toán thẻ', 'Điều hòa & Ổ cắm sạc']
};

export const mockReviews: Review[] = [
  {
    id: 'r1',
    customerName: 'Nguyễn Văn A',
    customerAvatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&q=80',
    rating: 5,
    comment: 'Không gian cà phê specialty số 1 Quận 1, cà phê rang mộc chuẩn vị, nhân viên phục vụ chu đáo tận tình!',
    date: 'Hôm nay',
    shopReply: {
      content: 'Cảm ơn anh A đã luôn ủng hộ The Workshop Coffee. Hẹn gặp lại anh vào buổi ghé tiếp theo ạ!',
      date: 'Hôm nay'
    }
  },
  {
    id: 'r2',
    customerName: 'Trần Thị B',
    customerAvatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150&q=80',
    rating: 5,
    comment: 'Trà đào cam sả thanh mát, bánh croissant thơm bơ nướng giòn rụm. Bàn đặt cạnh cửa sổ rất ưng ý.',
    date: '2 ngày trước',
    shopReply: {
      content: 'Dạ quán cảm ơn chị B rất nhiều! Chúc chị luôn có những khoảnh khắc thư giãn tuyệt vời tại quán.',
      date: '2 ngày trước'
    }
  },
  {
    id: 'r3',
    customerName: 'Lê Hoàng C',
    customerAvatar: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=150&q=80',
    rating: 4,
    comment: 'Cold brew đậm đà, chỗ ngồi thoải mái làm việc. Giờ cao điểm chiều hơi đông xíu nhưng phục vụ vẫn nhanh.',
    date: '3 ngày trước'
  },
  {
    id: 'r4',
    customerName: 'Vũ Quốc K',
    customerAvatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&q=80',
    rating: 5,
    comment: 'Quán có tính năng khóa bàn trước 30p rất tiện, đến nơi là có bàn sẵn sàng không phải chờ đợi.',
    date: '5 ngày trước',
    shopReply: {
      content: 'Cảm ơn bạn K đã đánh giá tốt về trải nghiệm đặt bàn trước tại Mobler!',
      date: '4 ngày trước'
    }
  }
];

