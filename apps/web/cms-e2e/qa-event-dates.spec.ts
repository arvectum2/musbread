import { test, expect } from "@playwright/test";
import { qaEventDates } from "./qa-event-dates";

test("synthetic event dates retain UTC midnight buffer across calendar boundaries", () => {
  expect(qaEventDates(new Date("2026-12-25T00:00:00Z")))
    .toEqual({ published: "2026-12-27", draft: "2026-12-28" });
  expect(qaEventDates(new Date("2026-12-31T23:59:59Z")))
    .toEqual({ published: "2027-01-02", draft: "2027-01-03" });
  expect(qaEventDates(new Date("2028-02-27T23:59:59Z")))
    .toEqual({ published: "2028-02-29", draft: "2028-03-01" });
  expect(qaEventDates(new Date("2027-02-27T00:00:00Z")))
    .toEqual({ published: "2027-03-01", draft: "2027-03-02" });
});
