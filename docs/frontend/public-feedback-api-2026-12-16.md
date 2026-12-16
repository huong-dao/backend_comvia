# Public API Góp ý cho website bên thứ ba (FEEDBACK-01), 2026-12-16

Rule: BR-FEEDBACK-05 (`docs/business/business-rules.md`). Website hiển thị menu "Góp ý" + badge, danh sách, chi tiết và form tạo hoàn toàn qua API; website không lưu dữ liệu góp ý.

## Quy tắc tích hợp

- Xác thực: header `x-api-key: <API key của workspace>` (cùng key với `/public/templates`). Ngoài ra `api_key` ở body/query vẫn được chấp nhận nhưng **không khuyến nghị** (lọt vào log/URL).
- **Gọi từ server của website** (ví dụ PHP/WordPress): trình duyệt gọi ajax về backend của website, backend đó gọi Comvia. **Không đặt API key trong JS trình duyệt** (ai mở DevTools cũng lấy được, đọc và spam được góp ý). Comvia không mở CORS cho các route này.
- `source` bắt buộc ở mọi request: tên miền của website (ví dụ `abc.com`). Server chuẩn hoá: bỏ `https://`, đường dẫn, query, `www.`, chữ thường (`https://WWW.Abc.com/lien-he` = `abc.com`). Không phải tên miền → `400`.
- Phạm vi dữ liệu: góp ý của **workspace gắn với API key** có đúng `source`. Mọi người dùng website thấy chung một danh sách; "đã đọc" là chung cho cả website. `source` không được xác thực: ai có API key đều đọc được góp ý của mọi `source` trong workspace đó, nên giữ bí mật key.
- Workspace không `ACTIVE` → `400 Workspace is not active` (như các endpoint `/public/*` khác).

## Item

```
{ id, category: 'FIRMOPS', title, content, source, status: 'PENDING'|'REPLIED',
  reply: string|null, repliedAt: ISO|null, createdAt: ISO, isUnread: boolean }
```
`isUnread = true` khi Admin đã trả lời mà website chưa mở chi tiết bản trả lời mới nhất (Admin sửa lại câu trả lời thì tính là chưa đọc lại).

## Endpoint

| Method | Path | Ghi chú |
|---|---|---|
| GET | `/public/feedbacks/unread-count?source=abc.com` | `{ count }`: số góp ý đã có trả lời mà website chưa đọc. Dùng cho badge menu. |
| GET | `/public/feedbacks?source=abc.com&page=1&limit=20&status=PENDING` | `{ data: Item[], meta: { page, limit, total, totalPages } }`, mới nhất trước. `limit` ≤ 100 (mặc định 20), `status` tuỳ chọn `PENDING`/`REPLIED`. |
| GET | `/public/feedbacks/:feedbackId?source=abc.com` | Chi tiết kèm `reply`. **Mở chi tiết tự đánh dấu đã đọc** (response trả `isUnread: false`); gọi lại `unread-count` để cập nhật badge. Sai `source`/workspace → `404`. |
| POST | `/public/feedbacks` | Body `{ title (≤200), content (≤5000), source (≤255) }` → `201` + Item (`status: PENDING`). Không có API sửa/xoá. |

Lỗi thường gặp: `400` thiếu/sai `source` hoặc dữ liệu không hợp lệ; `401` thiếu/sai API key; `404` không tìm thấy góp ý; `429` tạo quá **10 góp ý/phút** cho mỗi workspace (thử lại sau 1 phút).

## Ví dụ

```bash
curl -H "x-api-key: $COMVIA_API_KEY" \
  "https://api.comvia.cloud/api/v1/public/feedbacks/unread-count?source=abc.com"

curl -X POST -H "x-api-key: $COMVIA_API_KEY" -H "Content-Type: application/json" \
  -d '{"title":"Gợi ý","content":"Nội dung góp ý","source":"abc.com"}' \
  "https://api.comvia.cloud/api/v1/public/feedbacks"
```

Migration `20261216120000_feedback_site_read_at` phải được deploy trước khi gọi.
