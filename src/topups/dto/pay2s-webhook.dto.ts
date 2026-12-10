import { Transform, Type } from 'class-transformer';
import { IsNumber, IsOptional, IsString } from 'class-validator';

/**
 * Pay2S không cố định kiểu dữ liệu: IPN thật (2026-12-10) gửi `amount`,
 * `requestId`, `responseTime` dạng số dù tài liệu ghi là chuỗi. Đưa số về chuỗi
 * trước khi validate để không loại nhầm một giao dịch thành công. Chuỗi dùng để
 * ký (verifyPay2sSignature) cũng là chuỗi, nên String(số) là đúng giá trị Pay2S ký.
 */
const NumberToString = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'number' ? String(value) : value,
  );

export class Pay2SWebhookDto {
  @NumberToString()
  @IsString()
  partnerCode: string;

  /** Giá trị gửi sang Pay2S là `topupCode` (vd. `COMVIA_TOPUP_...`), Pay2S echo lại ở đây */
  @NumberToString()
  @IsString()
  orderId: string;

  @NumberToString()
  @IsString()
  requestId: string;

  @NumberToString()
  @IsString()
  amount: string;

  @NumberToString()
  @IsString()
  orderInfo: string;

  @NumberToString()
  @IsString()
  orderType: string;

  @NumberToString()
  @IsString()
  transId: string;

  @Type(() => Number)
  @IsNumber()
  resultCode: number;

  @NumberToString()
  @IsString()
  message: string;

  @NumberToString()
  @IsString()
  payType: string;

  @NumberToString()
  @IsString()
  responseTime: string;

  @IsOptional()
  @NumberToString()
  @IsString()
  extraData?: string;

  @IsOptional()
  @IsString()
  m2signature?: string;
}
