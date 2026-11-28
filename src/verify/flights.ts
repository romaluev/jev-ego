export const FLIGHTS_URL = "https://www.google.com/travel/flights?hl=en";

const DAYS_AHEAD = 45;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface FlightsTrip {
  goal: string;
  date: string;
  field: string;
  results: string;
}

export interface FlightVerification {
  passed: boolean;
  checks: Record<string, boolean>;
  visible_flights: string[];
}

export function flightsTrip(today: Date): FlightsTrip {
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + DAYS_AHEAD);
  const month = MONTHS[day.getMonth()]!;
  const weekday = WEEKDAYS[day.getDay()]!;
  const number = day.getDate();
  const year = day.getFullYear();
  return {
    goal:
      `Find one-way flights from Zurich to London on ${month} ${number}, ${year}, for one adult in economy. ` +
      "Stop when matching flight options are visible. Do not select or book a flight.",
    date: `${year}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(number).padStart(2, "0")}`,
    field: `${weekday.slice(0, 3)}, ${month.slice(0, 3)} ${number}`,
    results: `${weekday}, ${month} ${number}`,
  };
}

function dateInUrl(url: string, date: string): boolean {
  try {
    const parsed = new URL(url);
    const encoded = parsed.searchParams.get("tfs") ?? "";
    const padded = encoded + "=".repeat((4 - (encoded.length % 4)) % 4);
    const decoded = Buffer.from(padded, "base64url");
    return decoded.includes(Buffer.from(date));
  } catch {
    return false;
  }
}

export function verifyFlights(
  page: {
    url: string;
    text: string;
    actions: Array<{ label: string; value?: string }>;
  },
  trip: FlightsTrip,
): FlightVerification {
  const parsed = new URL(page.url);
  const values = Object.fromEntries(page.actions.map((action) => [action.label.trim(), action.value]));
  const flights = page.actions.map((action) => action.label).filter((label) => label.includes("Select flight"));
  const checks = {
    search_page: parsed.hostname === "www.google.com" && parsed.pathname === "/travel/flights/search",
    one_way: values["Change ticket type. One way"] === "One way",
    origin: values["Where from?"] === "Zürich",
    destination: values["Where to?"] === "London",
    date: values["Departure"] === trip.field,
    year: dateInUrl(page.url, trip.date) || page.text.includes(`departing ${trip.date}`),
    results: flights.length > 0 && flights.every((label) => label.includes(trip.results)),
  };
  return { passed: Object.values(checks).every(Boolean), checks, visible_flights: flights };
}
