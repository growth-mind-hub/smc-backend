const calendarTimestamp = date => date.toISOString().replace(/[-:]|\.\d{3}/g, '');
const calendarText = value => String(value ?? '').replace(/[\\;,]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n');

function foldCalendarLine(line) {
  let folded = '';
  let bytes = 0;
  for (const character of line) {
    const size = Buffer.byteLength(character);
    if (bytes + size > 75) {
      folded += '\r\n ';
      bytes = 1;
    }
    folded += character;
    bytes += size;
  }
  return folded;
}

export function bookingCalendar(booking) {
  const { booking_date: date, pickup_time: time } = booking;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time ?? '')) { return null; }
  const start = new Date(`${date}T${time}:00+08:00`);
  if (!Number.isFinite(start.getTime())) { return null; }
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const location = booking.pickup_address ?? '';
  const route = [location, booking.drop_address].filter(Boolean).join(' → ');
  const title = ['Singapore Maxicabs pickup', booking.booking_number, booking.customer_name, booking.customer_phone, route]
    .map(value => String(value ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean).join(' | ');
  const quote = booking.quote_snapshot;
  const tour = quote?.city_tour;
  const details = [
    ['Booking number', booking.booking_number],
    ['Customer', booking.customer_name],
    ['Pickup from', location],
    ['Drop-off', booking.drop_address],
    ['Pickup date', date],
    ['Pickup time (Singapore)', time],
    ['Vehicle', quote?.vehicle?.name],
    ['Service', quote?.service?.name],
    ...(tour ? [['Tour days', tour.days], ['Hours per day', tour.hours_per_day], ['Total tour hours', tour.total_hours]]
      : [['Booked hours', booking.hours]]),
    ['Add-ons', quote?.add_ons?.map(item => `${item.name} × ${item.quantity}`).join(', ')],
  ];
  const description = details.filter(([, value]) => value != null && value !== '')
    .map(([label, value]) => `${label}: ${value}`).join('\n');
  const google = new URL('https://calendar.google.com/calendar/render');
  google.search = new URLSearchParams({ action: 'TEMPLATE', text: title, details: description, location,
    dates: `${calendarTimestamp(start)}/${calendarTimestamp(end)}`, ctz: 'Asia/Singapore' });
  const outlook = new URL('https://outlook.live.com/calendar/0/deeplink/compose');
  outlook.search = new URLSearchParams({ rru: 'addevent', subject: title, body: description, location,
    startdt: start.toISOString(), enddt: end.toISOString() });

  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Singapore Maxicabs//Booking Calendar//EN',
    'BEGIN:VEVENT',
    `UID:${calendarText(booking.id ?? booking.booking_number)}@singaporemaxicabs.com.sg`,
    `DTSTAMP:${calendarTimestamp(new Date())}`,
    `DTSTART:${calendarTimestamp(start)}`,
    `DTEND:${calendarTimestamp(end)}`,
    `SUMMARY:${calendarText(title)}`,
    `DESCRIPTION:${calendarText(description)}`,
    `LOCATION:${calendarText(location)}`,
    'END:VEVENT', 'END:VCALENDAR', '',
  ];
  return { google, outlook, attachment: {
    filename: 'pickup-calendar.ics', contentType: 'text/calendar; charset=utf-8',
    content: lines.map(foldCalendarLine).join('\r\n'),
  } };
}
