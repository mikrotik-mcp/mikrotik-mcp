// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { DateRangePicker, DateTimePicker } from "../../ui/observability/kit";

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

/** The popover's wrapper stays at translate(0, -200%), off the screen, until it has an anchor. */
const placed = async (): Promise<boolean> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  const wrapper = document.querySelector<HTMLElement>("[data-radix-popper-content-wrapper]");
  expect(wrapper).not.toBeNull();
  return !wrapper!.style.transform.includes("-200%");
};

test.each([
  ["DateTimePicker", () => h(DateTimePicker, { label: "From", onChange: () => {} })],
  ["DateRangePicker", () => h(DateRangePicker, { label: "Period", onChange: () => {} } as never)],
])("%s opens its calendar at the button", async (_name, element) => {
  await act(async () => root.render(element()));
  const trigger = host.querySelector<HTMLButtonElement>("button.kit-trigger")!;
  await act(async () => trigger.click());
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(document.querySelector(".kit-pop")).not.toBeNull();
  expect(await placed()).toBe(true);
});

test("browses directly by month and year while preserving the selection and date bounds", async () => {
  const changes: (Date | undefined)[] = [];
  await act(async () =>
    root.render(
      h(DateTimePicker, {
        label: "Expires at",
        value: new Date(2026, 11, 15, 11, 30),
        min: new Date(2026, 0, 1),
        max: new Date(2028, 1, 21),
        onChange: (value) => changes.push(value),
      }),
    ),
  );
  await act(async () => host.querySelector<HTMLButtonElement>("button.kit-trigger")!.click());
  async function choose(label: string, value: string) {
    await act(async () =>
      document.querySelector<HTMLButtonElement>(`[role=combobox][aria-label="${label}"]`)!.click(),
    );
    const option = [...document.querySelectorAll<HTMLElement>("[role=option]")].find(
      (item) => item.textContent?.trim() === value,
    );
    expect(option).toBeDefined();
    await act(async () => option!.click());
  }
  await choose("Calendar year", "2028");
  await choose("Calendar month", "February");
  expect(document.querySelector('[role="grid"]')?.getAttribute("aria-label")).toBe("February 2028");
  expect(changes).toEqual([]);
  expect(document.querySelector<HTMLButtonElement>('[data-day="2028-02-22"]')?.disabled).toBe(true);
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[data-day="2028-02-21"]')!.click(),
  );
  expect(changes).toEqual([new Date(2028, 1, 21, 11, 30)]);
});
