import { Transform, Type } from 'class-transformer';
import { FeedbackCategory } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const FEEDBACK_STATUSES = ['PENDING', 'REPLIED'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export class CreateFeedbackDto {
  // Bỏ trống = COMVIA (góp ý cho chính Comvia từ menu Góp ý).
  @IsOptional()
  @IsEnum(FeedbackCategory)
  category?: FeedbackCategory;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  content!: string;

  // Bắt buộc khi category = FIRMOPS (website phát sinh góp ý); bỏ qua với
  // COMVIA vì nguồn do server tự dựng từ workspace + owner.
  @IsOptional()
  @IsString()
  @MaxLength(255)
  website?: string;
}

/** Tham số lọc dùng chung cho mọi danh sách góp ý (Owner, Admin, website). */
export type FeedbackListQuery = {
  page?: number;
  limit?: number;
  category?: FeedbackCategory;
  status?: FeedbackStatus;
  keyword?: string;
  unread?: boolean;
};

export class ReplyFeedbackDto {
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  reply!: string;
}

class PagingQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @IsOptional()
  @IsEnum(FeedbackCategory)
  category?: FeedbackCategory;

  @IsOptional()
  @IsIn(FEEDBACK_STATUSES)
  status?: FeedbackStatus;

  // Tìm theo tiêu đề / nội dung (ADMIN còn tìm được theo nguồn).
  @IsOptional()
  @IsString()
  keyword?: string;
}

export class ListMyFeedbacksQueryDto extends PagingQueryDto {
  // true = chỉ góp ý đã có trả lời mà Owner chưa đọc (BR-FEEDBACK-04).
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === undefined ? undefined : value === 'true' || value === true,
  )
  @IsBoolean()
  unread?: boolean;
}

export class ListAdminFeedbacksQueryDto extends PagingQueryDto {}

// ---- Public API (x-api-key), BR-FEEDBACK-05 ---------------------------------
// `api_key` chỉ là chỗ dự phòng để ApiKeyGuard đọc key từ body/query mà không
// bị ValidationPipe (forbidNonWhitelisted) chặn; khuyến nghị dùng header.

export class CreateSiteFeedbackDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  content!: string;

  // Tên miền website phát sinh góp ý, ví dụ abc.com (được chuẩn hoá khi lưu).
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  source!: string;

  @IsOptional()
  @IsString()
  api_key?: string;
}

export class SiteSourceQueryDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  source!: string;

  @IsOptional()
  @IsString()
  api_key?: string;
}

export class ListSiteFeedbacksQueryDto extends SiteSourceQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @IsOptional()
  @IsIn(FEEDBACK_STATUSES)
  status?: FeedbackStatus;
}
