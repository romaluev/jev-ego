import { expect, test } from "vitest";

import { flightsTrip, verifyFlights } from "../src/verify/flights.js";

test.each([
  [new Date(2026, 10, 28), "2027-01-12", "January 12, 2027", "Tue, Jan 12", "Tuesday, January 12"],
  [new Date(2026, 11, 31), "2027-02-14", "February 14, 2027", "Sun, Feb 14", "Sunday, February 14"],
  [new Date(2027, 0, 15), "2027-03-01", "March 1, 2027", "Mon, Mar 1", "Monday, March 1"],
  [new Date(2028, 0, 15), "2028-02-29", "February 29, 2028", "Tue, Feb 29", "Tuesday, February 29"],
])("the trip on %s is 45 days ahead: %s", (today, date, spoken, field, results) => {
  const trip = flightsTrip(today);
  expect(trip.date).toBe(date);
  expect(trip.goal).toContain(`from Zurich to London on ${spoken}, for one adult in economy`);
  expect(trip.field).toBe(field);
  expect(trip.results).toBe(results);
});

test("the trip ignores the time of day", () => {
  expect(flightsTrip(new Date(2026, 10, 28, 0, 0, 1))).toEqual(flightsTrip(new Date(2026, 10, 28, 23, 59, 59)));
});

const trip = flightsTrip(new Date(2026, 10, 28));

test.each(["Departure", "Where from?", "Where to?", "year", "results"] as const)(
  "flight verification rejects a wrong trip (%s)",
  (changed) => {
    const actual = {
      url: "https://www.google.com/travel/flights/search?tfs=example",
      text: "Track prices from Zürich to London departing 2027-01-12",
      actions: [
        { label: "Change ticket type. One way", value: "One way" },
        { label: "Where from?", value: "Zürich" },
        { label: "Where to?", value: "London" },
        { label: "Departure", value: "Tue, Jan 12" },
        { label: "Nonstop flight on Tuesday, January 12. Select flight", value: "" },
      ],
    };
    expect(verifyFlights(actual, trip).passed).toBe(true);
    if (changed === "year") {
      actual.text = actual.text.replace("2027", "2028");
    } else if (changed === "results") {
      actual.actions[4]!.label = "Nonstop flight on Sunday, September 20. Select flight";
    } else {
      const field = actual.actions.find((action) => action.label === changed);
      if (field) {
        field.value = "wrong";
      }
    }
    expect(verifyFlights(actual, trip).passed).toBe(false);
  },
);

test("the year check also reads the date encoded in the search URL", () => {
  const tfs = Buffer.from("\u0012\u001a\u0012\n2027-01-12j\u0007\u0012\u0003ZRH").toString("base64url");
  const page = {
    url: `https://www.google.com/travel/flights/search?tfs=${tfs}`,
    text: "",
    actions: [
      { label: "Change ticket type. One way", value: "One way" },
      { label: "Where from?", value: "Zürich" },
      { label: "Where to?", value: "London" },
      { label: "Departure", value: "Tue, Jan 12" },
      { label: "Nonstop flight on Tuesday, January 12. Select flight", value: "" },
    ],
  };
  expect(verifyFlights(page, trip).checks.year).toBe(true);
  expect(verifyFlights(page, flightsTrip(new Date(2026, 10, 29))).checks.year).toBe(false);
});
