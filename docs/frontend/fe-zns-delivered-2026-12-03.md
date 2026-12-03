# FE — Trạng thái "Đã nhận" của tin ZNS (2026-12-03)

BE bắt đầu điền `providerDeliveredAt` cho tin đã gửi khi Zalo báo tin đã tới điện thoại người nhận. Không đổi endpoint, tên field hay HTTP status. Contract gốc: [API guide](../FRONTEND_API_GUIDE_NEXTJS.mdc) mục 8 (provider fields của MessageLog). Rule: BR-MSG-03A.

**Trạng thái triển khai:** code trên `dev2`, chưa deploy. Field chỉ bắt đầu có giá trị sau khi deploy, đặt `ZALO_OA_SECRET_KEY`, trỏ Webhook URL của app Zalo về Comvia và bật quyền "Nhận sự kiện gửi tin qua SĐT". Trước đó field vẫn là `null` như hiện nay.

---

## 1. Field

`GET /workspaces/:workspaceId/messages/logs` — mỗi dòng đã có sẵn `providerDeliveredAt` (ISO datetime hoặc `null`).

| `status` | `providerDeliveredAt` | Ý nghĩa | Gợi ý hiển thị |
|---|---|---|---|
| `SUCCESS` | có giá trị | Zalo xác nhận tin đã tới Zalo Mobile của người nhận | "Đã nhận" + giờ nhận |
| `SUCCESS` | `null` | Zalo đã tiếp nhận lệnh gửi, **chưa có** xác nhận đã nhận | "Đã gửi" (hoặc "Chưa xác nhận") — **không** tô đỏ |
| `FAILED` | luôn `null` | Gửi thất bại, lý do ở `errorCode` | Giữ như hiện tại |

## 2. Lưu ý quan trọng

- `null` **không có nghĩa là thất bại**. Zalo không có sự kiện "không nhận được", và chỉ báo khi người dùng nhận trên **Zalo Mobile** (người chỉ dùng Zalo PC/Web, tắt máy lâu… sẽ không bao giờ có biên nhận). Đừng hiển thị "Không nhận được" hay tính vào tỷ lệ lỗi.
- Biên nhận đến **sau** lúc gửi (vài giây tới lâu hơn). Màn hình log cần tải lại/refetch mới thấy; không cần poll liên tục.
- Giờ nhận lấy từ `providerDeliveredAt`, không dùng `sentAt` hay `providerSentAt`.
- Dashboard/analytics không đổi trong đợt này.

## 3. Ngoài phạm vi

- Public API (API key) chưa có endpoint tra trạng thái từng tin; khách tích hợp chưa xem được "Đã nhận" qua API.
