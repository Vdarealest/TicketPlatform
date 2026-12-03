import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsString,
  MaxLength,
} from 'class-validator';
import { GuestTokenDto } from '../../reservations/dto/reservation.dto';

// Only for requests our own frontend sends. The SePay webhook keeps
// Record<string, unknown>: SePay decides those fields, and it is
// authenticated by its API key, not by shape.

export class CreatePaymentDto extends GuestTokenDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  reservationIds: number[];
}

export class ConfirmVietQRDto extends GuestTokenDto {
  @IsString()
  @MaxLength(64)
  orderId: string;
}

/** A buyer's bank account for a VietQR refund; the service checks values. */
export class RefundAccountDto {
  @IsString()
  @MaxLength(10)
  bankBin: string;

  @IsString()
  @MaxLength(40)
  accountNo: string;

  @IsString()
  @MaxLength(100)
  accountName: string;
}
