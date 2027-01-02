import { describe, expect, it } from "vite-plus/test";
import {
  displayDate,
  displayDatesInText,
  displayDateTime,
} from "../../ui/observability/lib/display-date";

describe("dashboard dates", () => {
  it("uses the local Gregorian day and a 24-hour clock", () => {
    expect(displayDateTime(new Date(2027, 0, 2, 0, 6, 9))).toBe("2 Jan 2027, 00:06:09");
    expect(displayDate(Number.NaN)).toBe("—");
  });

  it("converts every timestamp in a note and respects offsets", () => {
    const time = displayDateTime(Date.UTC(2027, 0, 2, 9, 16, 46, 684));
    expect(displayDatesInText("2027-01-02T09:16:46.684Z · CHR 2027-01-02T12:46:46+03:30")).toBe(
      `${time} · CHR ${time}`,
    );
  });

  it("keeps calendar dates on the same day and leaves invalid input and IDs alone", () => {
    expect(displayDatesInText("2024-02-29, 2027-02-29, v2027-01-02, 2027-01-02T25:00Z")).toBe(
      "29 Feb 2024, 2027-02-29, v2027-01-02, 2027-01-02T25:00Z",
    );
  });
});
