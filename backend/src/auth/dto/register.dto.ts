import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @IsEmail()
  email: string;

  /** Shown next to the user's reviews, so every account needs one. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString({ message: 'Vui lòng nhập họ và tên.' })
  @IsNotEmpty({ message: 'Vui lòng nhập họ và tên.' })
  @MaxLength(80, { message: 'Họ và tên tối đa 80 ký tự.' })
  name: string;

  @IsString()
  @MinLength(6)
  password: string;

  @IsOptional()
  @IsString()
  phone?: string;
}
