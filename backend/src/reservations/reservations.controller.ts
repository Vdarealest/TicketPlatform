import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  Request,
  UseGuards,
  ParseIntPipe,
} from '@nestjs/common';

import { ReservationsService } from './reservations.service';
import type { AuthRequest, OptionalAuthRequest } from '../auth/auth-request';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import {
  GuestTokenDto,
  ReservationIdsDto,
  ReserveGeneralDto,
  ReserveSeatsDto,
} from './dto/reservation.dto';

@Controller('reservations')
export class ReservationsController {
  constructor(private reservationsService: ReservationsService) {}

  // "My tickets" genuinely requires an account — guests have nowhere to log
  // back into, so this one stays strictly authenticated.
  @Get('my')
  @UseGuards(JwtAuthGuard)
  getMyReservations(@Request() req: AuthRequest) {
    return this.reservationsService.getMyReservations(req.user.userId);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  getReservation(
    @Param('id', ParseIntPipe) id: number,
    @Request() req: AuthRequest,
  ) {
    return this.reservationsService.getReservation(id, {
      userId: req.user.userId,
    });
  }

  // ── Guest-checkout-capable endpoints ──
  // OptionalJwtAuthGuard: works whether or not the caller is logged in. When
  // logged in, ownership ties to the user id as before. When not, the caller
  // must supply a guestEmail (to reserve) or guestToken (to look up/cancel) —
  // enforced in the service layer via ownsReservation().

  @Post(':ticketId/bulk')
  @UseGuards(OptionalJwtAuthGuard)
  reserveBulk(
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Body() body: ReserveSeatsDto,
    @Request() req: OptionalAuthRequest,
  ) {
    return this.reservationsService.reserveMultipleSeats(
      ticketId,
      body.seatIds,
      { userId: req.user?.userId, guestEmail: body.guestEmail },
    );
  }

  @Post(':ticketId/general')
  @UseGuards(OptionalJwtAuthGuard)
  reserveGeneral(
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Body() body: ReserveGeneralDto,
    @Request() req: OptionalAuthRequest,
  ) {
    return this.reservationsService.reserveGeneralAdmission(
      ticketId,
      body.quantity,
      { userId: req.user?.userId, guestEmail: body.guestEmail },
    );
  }

  @Post('bulk/details')
  @UseGuards(OptionalJwtAuthGuard)
  getMultiple(
    @Body() body: ReservationIdsDto,
    @Request() req: OptionalAuthRequest,
  ) {
    return this.reservationsService.getMultipleReservations(body.ids, {
      userId: req.user?.userId,
      guestToken: body.guestToken,
    });
  }

  @Post('bulk/cancel')
  @UseGuards(OptionalJwtAuthGuard)
  cancelMultiple(
    @Body() body: ReservationIdsDto,
    @Request() req: OptionalAuthRequest,
  ) {
    return this.reservationsService.cancelMultipleReservations(body.ids, {
      userId: req.user?.userId,
      guestToken: body.guestToken,
    });
  }

  @Post(':id/cancel')
  @UseGuards(OptionalJwtAuthGuard)
  cancel(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: GuestTokenDto,
    @Request() req: OptionalAuthRequest,
  ) {
    return this.reservationsService.cancelReservation(id, {
      userId: req.user?.userId,
      guestToken: body?.guestToken,
    });
  }
}
