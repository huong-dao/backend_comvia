import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

/**
 * Query của `GET /public/templates`. Phân trang là tuỳ chọn: không truyền
 * `page` lẫn `limit` thì trả mảng toàn bộ như trước (tương thích ngược).
 */
export class ListPublicTemplatesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  /** API key có thể gửi qua query (ApiKeyGuard đọc); khai báo để không bị forbidNonWhitelisted chặn. */
  @IsOptional()
  @IsString()
  api_key?: string;
}
