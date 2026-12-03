import {
  Controller,
  Post,
  Get,
  Body,
  Request,
  UseGuards,
  Headers,
  Param,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

import { PaymentsService } from './payments.service';
import type { OptionalAuthRequest } from '../auth/auth-request';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import {
  ConfirmVietQRDto,
  CreatePaymentDto,
  RefundAccountDto,
} from './dto/payment.dto';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  // All create/confirm endpoints below accept either a logged-in user (JWT)
  // or a guest carrying the guestToken from their reservation — see
  // OptionalJwtAuthGuard and Requester/ownsReservation for the enforcement.

  @Get('methods')
  getMethods() {
    return {
      vietqr: this.paymentsService.isVietQREnabled(),
      // true = test mode with an "I paid" button; false = wait for the bank.
      vietqrManual: this.paymentsService.isVietQRManual(),
    };
  }

  // SePay calls this for every transfer into the watched bank account. Body
  // left untyped on purpose: SePay decides its fields; the API key in the
  // Authorization header is what authenticates it.
  @Post('vietqr/webhook')
  sepayWebhook(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    return this.paymentsService.handleSepayWebhook(authorization, body);
  }

  @Post('vietqr/status')
  @UseGuards(OptionalJwtAuthGuard)
  vietqrStatus(
    @Body() body: ConfirmVietQRDto,
    @Request() req: OptionalAuthRequest,
  ) {
    return this.paymentsService.getVietQRStatus(body.orderId, {
      userId: req.user?.userId,
      guestToken: body.guestToken,
    });
  }

  // ── VietQR (test-friendly, no redirect) ──

  @Post('vietqr/create')
  @UseGuards(OptionalJwtAuthGuard)
  createVietQR(
    @Body() body: CreatePaymentDto,
    @Request() req: OptionalAuthRequest,
  ) {
    return this.paymentsService.createVietQR(body.reservationIds, {
      userId: req.user?.userId,
      guestToken: body.guestToken,
    });
  }

  @Post('vietqr/confirm')
  @UseGuards(OptionalJwtAuthGuard)
  confirmVietQR(
    @Body() body: ConfirmVietQRDto,
    @Request() req: OptionalAuthRequest,
  ) {
    return this.paymentsService.confirmVietQR(body.orderId, {
      userId: req.user?.userId,
      guestToken: body.guestToken,
    });
  }

  // ── Refunds (VietQR): the one-time link from the refund email ──

  @Get('refund/:token')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  getRefundRequest(@Param('token') token: string) {
    return this.paymentsService.getRefundRequest(token);
  }

  @Post('refund/:token')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  submitRefundAccount(
    @Param('token') token: string,
    @Body() body: RefundAccountDto,
  ) {
    return this.paymentsService.submitRefundAccount(token, body);
  }
}
