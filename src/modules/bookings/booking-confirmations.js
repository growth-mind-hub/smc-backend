import { sendBookingEmail } from './booking-email.js';
import { sendBookingWhatsapp } from './whatsapp.js';

export async function notifyBooking({ store, mailer, whatsapp, logger, requestId }, booking, kind = 'booking') {
  const results = await Promise.allSettled([
    sendBookingEmail(store, mailer, booking, kind),
    sendBookingWhatsapp(store, whatsapp, booking, kind),
  ]);
  for (const [index, result] of results.entries()) {
    const value = result.status === 'fulfilled' ? result.value : {};
    logger.info(JSON.stringify({ event: index === 0 ? 'paid_booking_email' : 'paid_booking_whatsapp',
      requestId, kind, status: result.status === 'rejected' ? 'ERROR' : value.status,
      duplicate: value.duplicate ?? false }));
  }
  const failed = results.find(result => result.status === 'rejected');
  if (failed) { throw failed.reason; }
}
