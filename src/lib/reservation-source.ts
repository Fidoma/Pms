export const bookingSources = {
  booking: 1,
  airbnb: 2,
  webmail: 3,
} as const;

export type BookingSource = (typeof bookingSources)[keyof typeof bookingSources];

export const sourceLabels: Record<BookingSource, string> = {
  [bookingSources.booking]: "Booking.com",
  [bookingSources.airbnb]: "Airbnb",
  [bookingSources.webmail]: "Webmail",
};
