/**
 * Tìm mã đơn Comvia trong nội dung chuyển khoản mà Pay2S WebHook báo về.
 *
 * Nội dung gửi sang Pay2S lúc tạo Collection Link là mã đơn bỏ ký tự đặc biệt:
 * - đơn nạp ví:        COMVIA_TOPUP_AB12CD34 -> COMVIAAB12CD34
 * - đơn subscription:  COMVIA_SUB_AB12CD34   -> COMVIASUBAB12CD34
 *
 * Ngân hàng thường thêm chữ vào trước/sau nội dung, ví dụ MB nối mã giao dịch:
 * `COMVIAD949FF2E 101226 15 27 17 6344ASCB02S74MGW 02S74MGW/121507`, nên mã được
 * tìm ở bất kỳ vị trí nào và chỉ lấy đúng 8 ký tự hex. Khớp nhầm vẫn an toàn:
 * mã phải tồn tại trong DB và số tiền phải khớp thì mới cộng.
 */
export type Pay2sBankContentMatch =
  | { kind: 'subscription'; suffix: string }
  | { kind: 'topup'; suffix: string };

// "S" của SUB không phải hex, nên nội dung subscription không bao giờ khớp mẫu
// nạp ví; vẫn kiểm subscription trước cho rõ ràng.
const SUBSCRIPTION_PATTERN = /COMVIASUB([0-9A-F]{8})/i;
const TOPUP_PATTERN = /COMVIA([0-9A-F]{8})/i;

export function matchPay2sBankContent(
  content: string | null | undefined,
): Pay2sBankContentMatch | null {
  if (!content) return null;

  const subscription = SUBSCRIPTION_PATTERN.exec(content);
  if (subscription) {
    return { kind: 'subscription', suffix: subscription[1].toUpperCase() };
  }

  const topup = TOPUP_PATTERN.exec(content);
  if (topup) {
    return { kind: 'topup', suffix: topup[1].toUpperCase() };
  }

  return null;
}
