# FE handoff — Góp ý (FEEDBACK-01), 2026-12-16

Rule: BR-FEEDBACK-01…04 (`docs/business/business-rules.md`). Mọi list trả `{ data, meta: { page, limit, total, totalPages } }`, sắp mới nhất trước.

## Item

```
{ id, category: 'COMVIA'|'FIRMOPS', title, content, source, status: 'PENDING'|'REPLIED',
  reply: string|null, repliedAt: ISO|null, createdAt: ISO }
```
Item cho **Owner** có thêm `isUnread: boolean` (có trả lời và Owner chưa đọc bản mới nhất). Admin không có `isUnread`.
Admin có thêm `workspaceId`, `repliedById`, `author: { id, fullName, email }`.

## Owner (header `Authorization` + `x-workspace-id`, chỉ OWNER; còn lại `403`)

| Method | Path | Ghi chú |
|---|---|---|
| POST | `/feedbacks` | Body `{ category?: 'COMVIA'\|'FIRMOPS' (mặc định COMVIA), title (≤200), content (≤5000), website? }`. `website` bắt buộc khi `FIRMOPS` (thiếu → 400), bị bỏ qua khi `COMVIA`. Không có API sửa/xóa. |
| GET | `/feedbacks` | Query `page`, `limit` (≤100, mặc định 20), `category`, `status` (`PENDING`/`REPLIED`), `unread=true` (chỉ góp ý chưa đọc), `keyword` (tiêu đề/nội dung). Chỉ góp ý của chính user. Dùng `isUnread` để tô đậm dòng. |
| GET | `/feedbacks/unread-count` | `{ count: number }` = số góp ý đã được Admin trả lời mà Owner chưa mở xem. Dùng cho badge menu Góp ý. |
| GET | `/feedbacks/:feedbackId` | Chi tiết kèm `reply`; góp ý của người khác → `404`. **Mở chi tiết tự đánh dấu đã đọc** (nếu có trả lời chưa đọc); response trả `isUnread: false`. Sau khi mở FE gọi lại `unread-count` (hoặc tự trừ 1) để cập nhật badge. |

## Admin (`Authorization`, không cần `x-workspace-id`)

| Method | Path | Ghi chú |
|---|---|---|
| GET | `/admin/feedbacks` | Cùng query như trên; `keyword` còn tìm theo `source`. Dùng `category` để chia tab "Comvia" / "Comvia FirmOps". |
| GET | `/admin/feedbacks/:feedbackId` | Chi tiết. |
| PUT | `/admin/feedbacks/:feedbackId/reply` | Body `{ reply (≤5000) }`. Gọi lại = sửa câu trả lời. Trả item đã cập nhật. |

### Badge

- **Owner:** `GET /feedbacks/unread-count`. Admin sửa lại câu trả lời sau khi Owner đã đọc thì góp ý đó tính là chưa đọc lại (count tăng lại). Danh sách/số đếm theo **user**, không theo workspace; nên refetch khi vào app, khi đổi workspace và theo chu kỳ polling của FE.
- **Admin:** không có endpoint mới. Dùng `GET /admin/feedbacks?status=PENDING&limit=1` rồi lấy `meta.total` (thêm `category=COMVIA`/`FIRMOPS` nếu cần số theo tab). Admin xem chi tiết không ảnh hưởng trạng thái đọc của Owner.

Migration `20261216100000_feedback` và `20261216110000_feedback_owner_read_at` phải được deploy trước khi gọi.
