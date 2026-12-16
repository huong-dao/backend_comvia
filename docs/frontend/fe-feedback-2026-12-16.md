# FE handoff — Góp ý (FEEDBACK-01), 2026-12-16

Rule: BR-FEEDBACK-01…04 (`docs/business/business-rules.md`). Mọi list trả `{ data, meta: { page, limit, total, totalPages } }`, sắp mới nhất trước.

## Item

```
{ id, category: 'COMVIA'|'FIRMOPS', title, content, source, status: 'PENDING'|'REPLIED',
  reply: string|null, repliedAt: ISO|null, createdAt: ISO }
```
Admin có thêm `workspaceId`, `repliedById`, `author: { id, fullName, email }`.

## Owner (header `Authorization` + `x-workspace-id`, chỉ OWNER; còn lại `403`)

| Method | Path | Ghi chú |
|---|---|---|
| POST | `/feedbacks` | Body `{ category?: 'COMVIA'\|'FIRMOPS' (mặc định COMVIA), title (≤200), content (≤5000), website? }`. `website` bắt buộc khi `FIRMOPS` (thiếu → 400), bị bỏ qua khi `COMVIA`. Không có API sửa/xóa. |
| GET | `/feedbacks` | Query `page`, `limit` (≤100, mặc định 20), `category`, `status` (`PENDING`/`REPLIED`), `keyword` (tiêu đề/nội dung). Chỉ góp ý của chính user. |
| GET | `/feedbacks/:feedbackId` | Chi tiết kèm `reply`; góp ý của người khác → `404`. |

## Admin (`Authorization`, không cần `x-workspace-id`)

| Method | Path | Ghi chú |
|---|---|---|
| GET | `/admin/feedbacks` | Cùng query như trên; `keyword` còn tìm theo `source`. Dùng `category` để chia tab "Comvia" / "Comvia FirmOps". |
| GET | `/admin/feedbacks/:feedbackId` | Chi tiết. |
| PUT | `/admin/feedbacks/:feedbackId/reply` | Body `{ reply (≤5000) }`. Gọi lại = sửa câu trả lời. Trả item đã cập nhật. |

Migration `20261216100000_feedback` phải được deploy trước khi gọi.
