/**
 * Every notification the server sends, written once per language.
 *
 * The server stores `event` + `params` and never the reader's language: the apps render
 * the text when it is shown, so switching language re-words notifications already in the
 * inbox. The server renders the same table for web push (in the user's saved language)
 * and for the stored Vietnamese `title`/`message`, which older clients still display.
 *
 * Template syntax: `{name}` is filled from params. A param whose name starts with `_` is a
 * selector: `{_when}` is replaced by `parts._when[params._when]` (itself filled), or by
 * nothing when the selector is absent. Selector names come from code, never from user
 * input, so a guest's text can only ever land in a plain `{name}` slot.
 *
 * Thai and Traditional Chinese were written by the developer, not a native translator —
 * see NEEDS_NATIVE_REVIEW.
 */

export type NotificationLanguage = 'vi' | 'en' | 'zh-TW' | 'th';
export type NotificationParams = Record<string, string | number>;

interface Text { title: string; message: string; parts?: Record<string, Record<string, string>> }

export const NOTIFICATION_TEXT = {
  // ---------------- to the guest ----------------
  booking_confirmed: {
    vi: { title: 'Quán đã xác nhận', message: '{shop} đã giữ bàn cho bạn lúc {time} ngày {date}.' },
    en: { title: 'Booking confirmed', message: '{shop} is holding a table for you at {time} on {date}.' },
    'zh-TW': { title: '店家已確認', message: '{shop} 已為你保留 {date} {time} 的座位。' },
    th: { title: 'ร้านยืนยันแล้ว', message: '{shop} กันโต๊ะให้คุณแล้ว เวลา {time} วันที่ {date}' }
  },
  booking_rejected: {
    vi: { title: 'Quán không nhận được đơn', message: '{shop} đã từ chối yêu cầu lúc {time}. Bạn thử khung giờ khác nhé.' },
    en: { title: 'The shop could not take your booking', message: '{shop} declined your request for {time}. Try another time slot.' },
    'zh-TW': { title: '店家無法接受訂位', message: '{shop} 婉拒了你 {time} 的訂位申請，請試試其他時段。' },
    th: { title: 'ร้านไม่สามารถรับการจองได้', message: '{shop} ปฏิเสธคำขอจองเวลา {time} ลองเลือกช่วงเวลาอื่นดูนะ' }
  },
  booking_cancelled: {
    vi: { title: 'Đơn đã bị huỷ', message: 'Đơn ở {shop} lúc {time} đã bị huỷ.' },
    en: { title: 'Booking cancelled', message: 'Your booking at {shop} for {time} was cancelled.' },
    'zh-TW': { title: '訂位已取消', message: '你在 {shop} {time} 的訂位已被取消。' },
    th: { title: 'การจองถูกยกเลิก', message: 'การจองที่ {shop} เวลา {time} ถูกยกเลิกแล้ว' }
  },
  booking_arrived: {
    vi: { title: 'Đã nhận bàn', message: 'Chúc bạn ngồi vui ở {shop}.' },
    en: { title: 'Checked in', message: 'Enjoy your time at {shop}.' },
    'zh-TW': { title: '已入座', message: '祝你在 {shop} 度過愉快時光。' },
    th: { title: 'เช็กอินแล้ว', message: 'ขอให้สนุกกับเวลาที่ {shop}' }
  },
  booking_completed: {
    vi: { title: 'Hoàn tất lượt ghé', message: 'Cảm ơn bạn đã ghé {shop}. Tiến độ nhiệm vụ của bạn vừa được cộng.' },
    en: { title: 'Visit complete', message: 'Thanks for visiting {shop}. Your mission progress has been updated.' },
    'zh-TW': { title: '造訪完成', message: '感謝你光臨 {shop}，你的任務進度已更新。' },
    th: { title: 'แวะร้านเสร็จสิ้น', message: 'ขอบคุณที่แวะมาที่ {shop} ความคืบหน้าภารกิจของคุณอัปเดตแล้ว' }
  },
  booking_no_show_reverted: {
    vi: { title: 'Quán đã gỡ ghi nhận không đến', message: '{shop} đã gỡ ghi nhận bạn không đến lúc {time} và giữ lại bàn cho bạn.' },
    en: { title: 'No-show mark removed', message: '{shop} removed the no-show mark for {time} and is holding your table again.' },
    'zh-TW': { title: '店家已撤銷未到記錄', message: '{shop} 已撤銷你 {time} 的未到記錄，並重新為你保留座位。' },
    th: { title: 'ร้านยกเลิกการบันทึกว่าไม่มาแล้ว', message: '{shop} ยกเลิกการบันทึกว่าคุณไม่มาเวลา {time} และกันโต๊ะให้คุณอีกครั้ง' }
  },
  booking_no_show: {
    vi: { title: 'Quán ghi nhận bạn không đến', message: '{shop} đã ghi nhận bạn không đến lúc {time}. Nếu bạn thật ra có tới, hãy báo lại với quán để gỡ.' },
    en: { title: 'Marked as a no-show', message: '{shop} recorded that you did not arrive at {time}. If you did come, tell the shop so they can remove it.' },
    'zh-TW': { title: '店家記錄你未到', message: '{shop} 記錄你 {time} 未到。如果你其實有到，請告知店家撤銷。' },
    th: { title: 'ร้านบันทึกว่าคุณไม่มา', message: '{shop} บันทึกว่าคุณไม่มาตามเวลา {time} หากคุณมาจริง โปรดแจ้งร้านเพื่อยกเลิก' }
  },
  booking_nudge: {
    vi: { title: 'Quán đang chờ bạn', message: '{shop} đang giữ bàn lúc {time} và hỏi bạn còn tới không. Mở lịch đặt bàn để báo "Tôi đang tới" hoặc huỷ đơn.' },
    en: { title: 'The shop is waiting for you', message: '{shop} is holding your {time} table and asks whether you are still coming. Open your bookings to say you are on your way, or cancel.' },
    'zh-TW': { title: '店家正在等你', message: '{shop} 正為你保留 {time} 的座位，想確認你是否還會到。請打開訂位，告知你在路上或取消訂位。' },
    th: { title: 'ร้านกำลังรอคุณอยู่', message: '{shop} กำลังกันโต๊ะเวลา {time} ไว้ให้และถามว่าคุณยังจะมาไหม เปิดการจองเพื่อแจ้งว่ากำลังไป หรือยกเลิก' }
  },
  booking_table_changed: {
    // i18n-exempt-start: bảng dịch, dòng dưới CHÍNH LÀ bản tiếng Việt
    vi: { title: 'Quán đề nghị đổi bàn', message: '{shop} đề nghị đổi bàn lúc {time} của bạn từ {from} sang {to}. Mở lịch đặt bàn để Đồng ý (đổi sang {to}) hoặc Không đồng ý (giữ {from}). Nếu bạn không đồng ý, hồ sơ của quán sẽ ghi "quán không chuẩn bị bàn" và bạn được huỷ mà không bị trừ điểm.' },
    // i18n-exempt-end
    en: { title: 'The shop proposes a new table', message: '{shop} proposes moving your {time} booking from table {from} to {to}. Open your bookings to Agree (move to {to}) or Disagree (keep {from}). If you disagree, the shop record will note "table not prepared" and you may cancel without losing points.' },
    'zh-TW': { title: '店家建議更換座位', message: '{shop} 建議將你 {time} 的訂位從 {from} 改到 {to}。請打開訂位選擇「同意」（改到 {to}）或「不同意」（保留 {from}）。若你不同意，店家紀錄將註記「店家未準備座位」，你也可以取消訂位而不扣分。' },
    th: { title: 'ร้านเสนอเปลี่ยนโต๊ะ', message: '{shop} เสนอย้ายการจองเวลา {time} ของคุณจากโต๊ะ {from} ไปโต๊ะ {to} เปิดการจองเพื่อกด "ยอมรับ" (ย้ายไป {to}) หรือ "ไม่ยอมรับ" (คงโต๊ะ {from}) หากไม่ยอมรับ ประวัติร้านจะถูกบันทึกว่า "ร้านไม่ได้เตรียมโต๊ะ" และคุณยกเลิกได้โดยไม่เสียคะแนน' }
  },
  complaint_reply: {
    // i18n-exempt-start: bảng dịch, dòng dưới CHÍNH LÀ bản tiếng Việt
    vi: { title: 'Tổng đài MOBLER đã trả lời', message: 'Tổng đài đã trả lời khiếu nại về lượt đặt ở {shop} lúc {time}. Mở lịch đặt bàn để xem.' },
    // i18n-exempt-end
    en: { title: 'MOBLER support replied', message: 'Support replied to your complaint about the {time} booking at {shop}. Open your bookings to read it.' },
    'zh-TW': { title: 'MOBLER 客服已回覆', message: '客服已回覆你對 {shop} {time} 訂位的申訴，請打開訂位查看。' },
    th: { title: 'ฝ่ายช่วยเหลือ MOBLER ตอบแล้ว', message: 'ฝ่ายช่วยเหลือตอบเรื่องร้องเรียนการจองที่ {shop} เวลา {time} แล้ว เปิดการจองเพื่ออ่าน' }
  },
  complaint_resolved: {
    // i18n-exempt-start: bảng dịch, dòng dưới CHÍNH LÀ bản tiếng Việt
    vi: { title: 'Khiếu nại đã được xử lý', message: 'Khiếu nại về lượt đặt ở {shop} lúc {time} đã được tổng đài xử lý. Mở lịch đặt bàn để xem kết quả.' },
    // i18n-exempt-end
    en: { title: 'Complaint resolved', message: 'Your complaint about the {time} booking at {shop} has been resolved. Open your bookings to see the outcome.' },
    'zh-TW': { title: '申訴已處理', message: '你對 {shop} {time} 訂位的申訴已處理，請打開訂位查看結果。' },
    th: { title: 'ดำเนินการเรื่องร้องเรียนแล้ว', message: 'เรื่องร้องเรียนการจองที่ {shop} เวลา {time} ได้รับการดำเนินการแล้ว เปิดการจองเพื่อดูผล' }
  },
  complaint_rejected: {
    // i18n-exempt-start: bảng dịch, dòng dưới CHÍNH LÀ bản tiếng Việt
    vi: { title: 'Khiếu nại không được chấp nhận', message: 'Tổng đài không chấp nhận khiếu nại về lượt đặt ở {shop} lúc {time}. Mở lịch đặt bàn để xem lý do.' },
    // i18n-exempt-end
    en: { title: 'Complaint not accepted', message: 'Support did not accept your complaint about the {time} booking at {shop}. Open your bookings to see why.' },
    'zh-TW': { title: '申訴未被受理', message: '客服未受理你對 {shop} {time} 訂位的申訴，請打開訂位查看原因。' },
    th: { title: 'ไม่รับเรื่องร้องเรียน', message: 'ฝ่ายช่วยเหลือไม่รับเรื่องร้องเรียนการจองที่ {shop} เวลา {time} เปิดการจองเพื่อดูเหตุผล' }
  },
  booking_released: {
    vi: { title: 'Bàn của bạn đã được nhả', message: 'Quá giờ hẹn ở {shop} mà chưa thấy bạn nhận bàn, nên bàn đã được mở lại cho khách khác. Bạn vẫn đặt lại được nếu còn chỗ.' },
    en: { title: 'Your table was released', message: 'Your booking time at {shop} passed without a check-in, so the table was opened to other guests. You can still book again if there is space.' },
    'zh-TW': { title: '你的座位已釋出', message: '已過了你在 {shop} 的預約時間仍未報到，座位已開放給其他客人。若還有空位，你仍可重新訂位。' },
    th: { title: 'โต๊ะของคุณถูกปล่อยแล้ว', message: 'เลยเวลานัดที่ {shop} แล้วแต่คุณยังไม่ได้เช็กอิน โต๊ะจึงเปิดให้ลูกค้าคนอื่น คุณยังจองใหม่ได้หากมีที่ว่าง' }
  },
  booking_request_expired: {
    vi: { title: 'Quán không phản hồi yêu cầu', message: '{shop} chưa trả lời yêu cầu đặt bàn lúc {time} của bạn và giờ hẹn đã qua, nên yêu cầu được đóng lại. Bạn không bị tính là vắng mặt. Bạn có thể đặt lại giờ khác hoặc chọn quán khác.' },
    en: { title: 'The shop did not respond', message: '{shop} did not answer your booking request for {time} and the time has passed, so the request was closed. It does not count as a no-show. You can book another time or choose another shop.' },
    'zh-TW': { title: '店家未回覆申請', message: '{shop} 未回覆你 {time} 的訂位申請，且預約時間已過，因此申請已關閉。這不會記為未到。你可以改訂其他時間或選擇其他店家。' },
    th: { title: 'ร้านไม่ตอบคำขอ', message: '{shop} ไม่ได้ตอบคำขอจองเวลา {time} ของคุณและเลยเวลานัดแล้ว คำขอจึงถูกปิด ไม่นับว่าคุณไม่มา คุณจองเวลาอื่นหรือเลือกร้านอื่นได้' }
  },
  booking_reminder: {
    vi: { title: 'Sắp tới giờ hẹn', message: 'Bàn ở {shop} giữ cho bạn lúc {time}. Nếu tới trễ, bấm "Tôi đang tới" để giữ thêm.' },
    en: { title: 'Your booking is coming up', message: 'Your table at {shop} is held for {time}. Running late? Say you are on your way to hold it longer.' },
    'zh-TW': { title: '預約時間快到了', message: '{shop} 為你保留了 {time} 的座位。若會遲到，請告知你在路上以延長保留。' },
    th: { title: 'ใกล้ถึงเวลานัดแล้ว', message: 'โต๊ะที่ {shop} กันไว้ให้คุณเวลา {time} หากจะมาสาย แจ้งว่ากำลังไปเพื่อกันโต๊ะต่อ' }
  },
  booking_due: {
    vi: { title: 'Đã đến giờ hẹn', message: 'Bàn của bạn ở {shop} đang được giữ từ {time}. Tới nơi thì đưa mã đặt bàn cho quán để nhận bàn. Nếu còn trên đường, bấm "Tôi đang tới".' },
    en: { title: 'It is time for your booking', message: 'Your table at {shop} has been held since {time}. When you arrive, show your booking code to check in. Still on the way? Say so in the app.' },
    'zh-TW': { title: '預約時間到了', message: '你在 {shop} 的座位自 {time} 起保留中。抵達後請出示訂位代碼報到。若還在路上，請在 App 中告知。' },
    th: { title: 'ถึงเวลานัดแล้ว', message: 'โต๊ะของคุณที่ {shop} กันไว้ตั้งแต่ {time} เมื่อถึงแล้วแสดงรหัสการจองให้ร้านเพื่อเช็กอิน หากยังอยู่ระหว่างทาง แจ้งในแอป' }
  },
  booking_adjusted: {
    vi: { title: 'Ghi nhận đơn đặt bàn đã được điều chỉnh', message: 'Mobler đã điều chỉnh lại ghi nhận về đơn {booking} ở {shop} do {_cause}.',
      parts: { _cause: { SHOP_WRONG_CONFIRM: 'quán ghi nhận nhầm', NOTICE_NOT_DELIVERED: 'thông báo không đến kịp', other: 'lỗi hệ thống' } } },
    en: { title: 'Booking record corrected', message: 'Mobler corrected the record of booking {booking} at {shop}: {_cause}.',
      parts: { _cause: { SHOP_WRONG_CONFIRM: 'the shop recorded it by mistake', NOTICE_NOT_DELIVERED: 'the notice did not reach you in time', other: 'a system error' } } },
    'zh-TW': { title: '訂位記錄已調整', message: 'Mobler 已調整你在 {shop} 的訂位 {booking} 記錄，原因：{_cause}。',
      parts: { _cause: { SHOP_WRONG_CONFIRM: '店家誤記', NOTICE_NOT_DELIVERED: '通知未及時送達', other: '系統錯誤' } } },
    th: { title: 'บันทึกการจองได้รับการแก้ไข', message: 'Mobler แก้ไขบันทึกการจอง {booking} ที่ {shop} แล้ว เนื่องจาก{_cause}',
      parts: { _cause: { SHOP_WRONG_CONFIRM: 'ร้านบันทึกผิด', NOTICE_NOT_DELIVERED: 'การแจ้งเตือนส่งไม่ทันเวลา', other: 'ระบบขัดข้อง' } } }
  },

  // ---------------- to the shop's staff ----------------
  shop_booking_new: {
    vi: { title: '{_auto}', message: '{guest} · {guests} khách · {time} ngày {date}{_history}',
      parts: { _auto: { yes: 'Đơn mới đã tự xác nhận', no: 'Có đơn đặt bàn mới' }, _history: { has: ' · khách này có {no_shows} lần không đến trong {days} ngày qua' } } },
    en: { title: '{_auto}', message: '{guest} · {guests} guests · {time} on {date}{_history}',
      parts: { _auto: { yes: 'New booking auto-confirmed', no: 'New booking request' }, _history: { has: ' · this guest did not show up {no_shows} times in the last {days} days' } } },
    'zh-TW': { title: '{_auto}', message: '{guest} · {guests} 位 · {date} {time}{_history}',
      parts: { _auto: { yes: '新訂位已自動確認', no: '新的訂位申請' }, _history: { has: ' · 這位客人過去 {days} 天內有 {no_shows} 次未到' } } },
    th: { title: '{_auto}', message: '{guest} · {guests} คน · {time} วันที่ {date}{_history}',
      parts: { _auto: { yes: 'การจองใหม่ยืนยันอัตโนมัติแล้ว', no: 'มีคำขอจองใหม่' }, _history: { has: ' · ลูกค้ารายนี้ไม่มา {no_shows} ครั้งใน {days} วันที่ผ่านมา' } } }
  },
  shop_booking_cancelled: {
    vi: { title: 'Khách đã hủy đơn', message: '{guest} đã hủy lịch {time}{_table} — {_when}. Bàn đã được mở lại.{_reason}',
      parts: {
        _table: { has: ' ({table})' },
        _when: { later: 'cho ngày {date}', past: 'cho ngày {date} (đã qua)', before: 'trước giờ hẹn {minutes} phút', after: 'sau giờ hẹn {minutes} phút' },
        _reason: { has: ' Lý do khách ghi: "{reason}"' }
      } },
    en: { title: 'Guest cancelled', message: '{guest} cancelled the {time} booking{_table} — {_when}. The table is open again.{_reason}',
      parts: {
        _table: { has: ' ({table})' },
        _when: { later: 'for {date}', past: 'for {date} (already past)', before: '{minutes} min before the booking time', after: '{minutes} min after the booking time' },
        _reason: { has: ' Guest’s reason: "{reason}"' }
      } },
    'zh-TW': { title: '客人已取消訂位', message: '{guest} 已取消 {time} 的訂位{_table}（{_when}）。座位已重新開放。{_reason}',
      parts: {
        _table: { has: '（{table}）' },
        _when: { later: '{date} 的訂位', past: '{date} 的訂位，已過', before: '預約時間前 {minutes} 分鐘', after: '預約時間後 {minutes} 分鐘' },
        _reason: { has: '客人留言：「{reason}」' }
      } },
    th: { title: 'ลูกค้ายกเลิกการจอง', message: '{guest} ยกเลิกการจองเวลา {time}{_table} — {_when} โต๊ะเปิดว่างอีกครั้งแล้ว{_reason}',
      parts: {
        _table: { has: ' ({table})' },
        _when: { later: 'สำหรับวันที่ {date}', past: 'สำหรับวันที่ {date} (ผ่านไปแล้ว)', before: 'ก่อนเวลานัด {minutes} นาที', after: 'หลังเวลานัด {minutes} นาที' },
        _reason: { has: ' เหตุผลจากลูกค้า: "{reason}"' }
      } }
  },
  shop_guest_running_late: {
    vi: { title: 'Khách báo đang trên đường', message: '{guest} (hẹn {time}) báo tới trễ khoảng {minutes} phút.' },
    en: { title: 'Guest is on the way', message: '{guest} (booked for {time}) will be about {minutes} min late.' },
    'zh-TW': { title: '客人表示在路上', message: '{guest}（預約 {time}）表示會晚到約 {minutes} 分鐘。' },
    th: { title: 'ลูกค้าแจ้งว่ากำลังเดินทาง', message: '{guest} (นัด {time}) แจ้งว่าจะมาสายประมาณ {minutes} นาที' }
  },
  shop_booking_released: {
    vi: { title: 'Bàn được nhả tự động', message: '{guest} chưa nhận bàn lúc {time}. Bàn đã mở lại. Nếu khách thật ra có đến, bấm "Khách có đến" để gỡ.' },
    en: { title: 'Table released automatically', message: '{guest} did not check in at {time}. The table is open again. If the guest did come, mark them as arrived to undo it.' },
    'zh-TW': { title: '座位已自動釋出', message: '{guest} 未在 {time} 報到，座位已重新開放。若客人其實有到，請標記為已到以撤銷。' },
    th: { title: 'ปล่อยโต๊ะอัตโนมัติแล้ว', message: '{guest} ไม่ได้เช็กอินเวลา {time} โต๊ะเปิดว่างอีกครั้ง หากลูกค้ามาจริง ให้ทำเครื่องหมายว่ามาแล้วเพื่อยกเลิก' }
  },
  shop_request_expired: {
    vi: { title: 'Yêu cầu đặt bàn hết hạn', message: 'Yêu cầu của {guest} lúc {time} đã quá giờ hẹn mà quán chưa xác nhận hay từ chối, nên hệ thống đóng lại. Khách đã được thông báo.' },
    en: { title: 'Booking request expired', message: 'The request from {guest} for {time} passed its time without being confirmed or declined, so the system closed it. The guest has been told.' },
    'zh-TW': { title: '訂位申請已過期', message: '{guest} {time} 的訂位申請已過預約時間，店家未確認也未婉拒，系統已將其關閉，並已通知客人。' },
    th: { title: 'คำขอจองหมดอายุ', message: 'คำขอของ {guest} เวลา {time} เลยเวลานัดแล้วโดยร้านยังไม่ได้ยืนยันหรือปฏิเสธ ระบบจึงปิดคำขอ และแจ้งลูกค้าแล้ว' }
  },
  shop_booking_change_requested: {
    // i18n-exempt-start: bảng dịch, dòng dưới CHÍNH LÀ bản tiếng Việt
    vi: { title: 'Khách xin sửa lượt đặt', message: '{guest} xin sửa lượt đặt {time}: bàn {to}, {guests} người. Mở lịch đặt bàn để chấp nhận hoặc từ chối.' },
    // i18n-exempt-end
    en: { title: 'Guest asks to change a booking', message: '{guest} asks to change the {time} booking: table {to}, {guests} guests. Open bookings to accept or decline.' },
    'zh-TW': { title: '客人申請修改訂位', message: '{guest} 申請修改 {time} 的訂位：座位 {to}，{guests} 人。請打開訂位接受或拒絕。' },
    th: { title: 'ลูกค้าขอแก้ไขการจอง', message: '{guest} ขอแก้ไขการจองเวลา {time}: โต๊ะ {to} จำนวน {guests} คน เปิดการจองเพื่อยอมรับหรือปฏิเสธ' }
  },
  booking_change_accepted: {
    // i18n-exempt-start: bảng dịch, dòng dưới CHÍNH LÀ bản tiếng Việt
    vi: { title: 'Quán đã nhận thay đổi', message: '{shop} đã nhận thay đổi lượt đặt {time} của bạn: bàn {to}, {guests} người.' },
    // i18n-exempt-end
    en: { title: 'Change accepted', message: '{shop} accepted your change to the {time} booking: table {to}, {guests} guests.' },
    'zh-TW': { title: '店家已接受修改', message: '{shop} 已接受你 {time} 訂位的修改：座位 {to}，{guests} 人。' },
    th: { title: 'ร้านยอมรับการแก้ไขแล้ว', message: '{shop} ยอมรับการแก้ไขการจองเวลา {time} ของคุณแล้ว: โต๊ะ {to} จำนวน {guests} คน' }
  },
  booking_change_declined: {
    // i18n-exempt-start: bảng dịch, dòng dưới CHÍNH LÀ bản tiếng Việt
    vi: { title: 'Quán không nhận thay đổi', message: '{shop} không nhận thay đổi lượt đặt {time}. Lượt đặt của bạn giữ nguyên như cũ.' },
    // i18n-exempt-end
    en: { title: 'Change declined', message: '{shop} declined your change to the {time} booking. Your booking stays as it was.' },
    'zh-TW': { title: '店家未接受修改', message: '{shop} 未接受你 {time} 訂位的修改，原訂位維持不變。' },
    th: { title: 'ร้านไม่ยอมรับการแก้ไข', message: '{shop} ไม่ยอมรับการแก้ไขการจองเวลา {time} การจองของคุณยังคงเดิม' }
  },
  shop_table_change_declined: {
    // i18n-exempt-start: bảng dịch, dòng dưới CHÍNH LÀ bản tiếng Việt
    vi: { title: 'Khách không đồng ý đổi bàn', message: '{guest} không đồng ý đổi bàn lúc {time} từ {from} sang {to}. Đã ghi vào hồ sơ quán: quán không chuẩn bị bàn. Khách được huỷ mà không bị trừ điểm.' },
    // i18n-exempt-end
    en: { title: 'Guest disagreed with the table change', message: '{guest} disagreed with moving the {time} booking from {from} to {to}. Recorded on the shop record: table not prepared. The guest may cancel without losing points.' },
    'zh-TW': { title: '客人不同意更換座位', message: '{guest} 不同意將 {time} 的訂位從 {from} 改到 {to}。已記入店家紀錄：店家未準備座位。客人可取消訂位而不扣分。' },
    th: { title: 'ลูกค้าไม่ยอมรับการเปลี่ยนโต๊ะ', message: '{guest} ไม่ยอมรับการย้ายการจองเวลา {time} จาก {from} ไป {to} บันทึกในประวัติร้านแล้ว: ร้านไม่ได้เตรียมโต๊ะ ลูกค้ายกเลิกได้โดยไม่เสียคะแนน' }
  }
} satisfies Record<string, Record<NotificationLanguage, Text>>;

export type NotificationEvent = keyof typeof NOTIFICATION_TEXT;
export const NOTIFICATION_EVENTS = Object.keys(NOTIFICATION_TEXT) as NotificationEvent[];

/** Keys written in th / zh-TW without a native translator; replace when reviewed. */
export const NEEDS_NATIVE_REVIEW: { language: NotificationLanguage; event: NotificationEvent }[] =
  NOTIFICATION_EVENTS.flatMap(event => (['th', 'zh-TW'] as const).map(language => ({ language, event })));

/**
 * Title and message in `language`. A notification with no `event` (written before events
 * existed) or with one this build does not know (written by a newer server) keeps the
 * stored text, so nothing in an inbox ever renders blank.
 */
export function renderNotification(
  n: { event?: string; params?: NotificationParams; title?: string; message?: string },
  language: string | undefined
): { title: string; message: string } {
  const byLang = n.event ? (NOTIFICATION_TEXT as Record<string, Record<string, Text>>)[n.event] : undefined;
  const text = byLang && (byLang[language || 'vi'] || byLang.vi);
  if (!text) return { title: n.title || '', message: n.message || '' };
  const p = n.params || {};
  const fill = (s: string): string =>
    s.replace(/\{(_?\w+)\}/g, (_, k: string) => (k.startsWith('_') ? fill(text.parts?.[k]?.[String(p[k])] ?? '') : String(p[k] ?? '')));
  return { title: fill(text.title), message: fill(text.message) };
}
