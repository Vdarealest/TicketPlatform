import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Query,
  Req,
  UseGuards,
  ParseIntPipe,
} from '@nestjs/common';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AdminGuard } from '../auth/guards/admin.guard';
import { AdminService } from './admin.service';
import { PaymentsService } from '../payments/payments.service';
import type { AuthRequest } from '../auth/auth-request';
import type { SeatLayout } from '../venues/seat-layout';
import {
  CreateEventDto,
  CreateTicketDto,
  CreateUserDto,
  CreateVenueDto,
  RequiredAdminPasswordDto,
  UpdateEventDto,
  UpdateTicketDto,
  UpdateUserDto,
  UpdateVenueDto,
  CopyLayoutDto,
} from './dto/admin.dto';

@Controller('admin')
@UseGuards(JwtAuthGuard, AdminGuard)
export class AdminController {
  constructor(
    private adminService: AdminService,
    private paymentsService: PaymentsService,
  ) {}

  // ─── Dashboard ────────────────────────────────────────────────────────────

  @Get('dashboard')
  getDashboard() {
    return this.adminService.getDashboardStats();
  }

  // ─── Events ───────────────────────────────────────────────────────────────

  @Get('events')
  getEvents() {
    return this.adminService.getEvents();
  }

  @Get('events/:id')
  getEvent(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.getEvent(id);
  }

  @Post('events')
  createEvent(@Body() body: CreateEventDto) {
    return this.adminService.createEvent(body);
  }

  @Put('events/:id')
  updateEvent(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateEventDto,
  ) {
    return this.adminService.updateEvent(id, body);
  }

  @Delete('events/:id')
  deleteEvent(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.deleteEvent(id);
  }

  // ─── Tickets ──────────────────────────────────────────────────────────────

  @Post('events/:eventId/tickets')
  addTicket(
    @Param('eventId', ParseIntPipe) eventId: number,
    @Body() body: CreateTicketDto,
  ) {
    return this.adminService.addTicketToEvent(eventId, body);
  }

  @Put('tickets/:ticketId')
  updateTicket(
    @Param('ticketId', ParseIntPipe) ticketId: number,
    @Body() body: UpdateTicketDto,
  ) {
    return this.adminService.updateTicket(ticketId, body);
  }

  @Delete('tickets/:ticketId')
  deleteTicket(@Param('ticketId', ParseIntPipe) ticketId: number) {
    return this.adminService.deleteTicket(ticketId);
  }

  // ─── Seat Layout ──────────────────────────────────────────────────────────

  @Get('events/:id/seat-layout')
  getSeatLayout(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.getSeatLayout(id);
  }

  @Put('events/:id/seat-layout')
  // The designer's layout JSON (sections, shapes, seat positions) is stored
  // as-is in a jsonb column; AdminService validates what it reads from it.
  saveSeatLayout(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: SeatLayout,
  ) {
    return this.adminService.saveSeatLayout(id, body);
  }

  /** Other events whose seat map can be copied onto this one. */
  @Get('events/:id/layout-sources')
  getLayoutSources(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.getLayoutSources(id);
  }

  @Post('events/:id/copy-layout')
  copyLayout(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: CopyLayoutDto,
  ) {
    return this.adminService.copyLayout(id, body.fromEventId, body.tiers);
  }

  @Post('events/:id/generate-seats')
  generateSeats(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.generateSeatsFromLayout(id);
  }

  // ─── Venues ───────────────────────────────────────────────────────────────

  @Get('venues')
  getVenues() {
    return this.adminService.getVenues();
  }

  @Get('venues/:id')
  getVenue(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.getVenue(id);
  }

  @Post('venues')
  createVenue(@Body() body: CreateVenueDto) {
    return this.adminService.createVenue(body);
  }

  @Put('venues/:id')
  updateVenue(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateVenueDto,
  ) {
    return this.adminService.updateVenue(id, body);
  }

  @Delete('venues/:id')
  deleteVenue(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.deleteVenue(id);
  }

  @Put('venues/:id/layout')
  saveVenueLayout(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: SeatLayout,
  ) {
    return this.adminService.saveVenueLayout(id, body);
  }

  // ─── Users ────────────────────────────────────────────────────────────────

  @Get('users')
  getUsers() {
    return this.adminService.getUsers();
  }

  @Get('users/:id')
  getUserDetail(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.getUserDetail(id);
  }

  @Post('users')
  createUser(@Body() body: CreateUserDto, @Req() req: AuthRequest) {
    return this.adminService.createUser(body, req.user.userId);
  }

  @Put('users/:id')
  updateUser(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateUserDto,
    @Req() req: AuthRequest,
  ) {
    return this.adminService.updateUser(
      id,
      body,
      req.user.userId,
      body.adminPassword,
    );
  }

  @Delete('users/:id')
  deleteUser(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: RequiredAdminPasswordDto,
    @Req() req: AuthRequest,
  ) {
    return this.adminService.deleteUser(
      id,
      req.user.userId,
      body.adminPassword,
    );
  }

  // ─── Orders ───────────────────────────────────────────────────────────────

  @Get('orders')
  getOrders(@Query('status') status?: string) {
    return this.adminService.getOrders(status);
  }

  @Get('orders/:id')
  getOrder(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.getOrder(id);
  }

  // ─── Refunds ──────────────────────────────────────────────────────────────

  @Get('refunds')
  getRefunds(@Query('status') status?: string) {
    return this.adminService.getRefunds(
      status === 'REFUNDED' ? 'REFUNDED' : 'REFUND_REQUIRED',
    );
  }

  /** Emails the buyer again; a VietQR buyer gets a new link (the old one stops). */
  @Get('refunds/:id/preview')
  previewRefundNotice(@Param('id', ParseIntPipe) id: number) {
    return this.paymentsService.previewRefundNotice(id);
  }

  @Post('refunds/:id/notify')
  resendRefundNotice(@Param('id', ParseIntPipe) id: number) {
    return this.paymentsService.resendRefundNotice(id);
  }

  @Post('refunds/:id/done')
  markRefunded(@Param('id', ParseIntPipe) id: number) {
    return this.adminService.markRefunded(id);
  }
}
