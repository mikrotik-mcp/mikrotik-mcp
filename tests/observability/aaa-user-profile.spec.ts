// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { AaaView } from "../../ui/observability/pages/aaa/aaa";
import { api, postJson } from "../../ui/observability/services/api";
import { generateUserPassword } from "../../ui/observability/pages/aaa/aaa-user-credentials";
import { toast } from "../../ui/observability/lib/toast-action";
import { choose as chooseKit, kitControl, kitValue } from "../_stubs/kit";

vi.mock("../../ui/observability/services/api", () => ({ api: vi.fn(), postJson: vi.fn() }));
vi.mock("../../ui/observability/pages/aaa/um-reports", () => ({
  UmReports: ({ tabs }: { tabs: unknown }) => tabs,
}));
vi.mock("../../ui/observability/lib/toast-action", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.hoisted(() => Reflect.deleteProperty(Element.prototype, "animate"));
let host: HTMLDivElement;
let root: Root;
let profileMode: "ok" | "empty" | "error" = "ok";
let assignments: Record<string, string>[];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  profileMode = "ok";
  assignments = [{ ".id": "*1", user: "existing", profile: "Monthly", state: "running-active" }];
  vi.mocked(api).mockImplementation(async (path) => {
    if (path === "/api/devices")
      return { defaultDevice: "home", devices: [{ name: "home" }, { name: "remote" }] };
    if (path.startsWith("/api/aaa/list/um-profiles")) {
      if (profileMode === "error") throw new Error("Device disconnected");
      return {
        available: true,
        rows:
          profileMode === "empty"
            ? []
            : [
                { name: "Monthly", validity: "30d", "starts-when": "first-auth" },
                { name: "10M-Standard", validity: "unlimited", "starts-when": "first-auth" },
              ],
      };
    }
    if (path.startsWith("/api/aaa/list/um-user-profiles"))
      return { available: true, rows: assignments };
    return {
      available: true,
      rows: [
        {
          name: "existing",
          group: "default",
          "shared-users": "2",
          password: "••••••",
          "otp-secret": "••••••",
          comment: "A template",
          "total-download": "1000",
        },
        { name: "existing-copy" },
      ],
    };
  });
  vi.mocked(postJson).mockResolvedValue({
    ok: true,
    message: "User created and profile assigned.",
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (el) => el.textContent === label,
  )!;
const click = async (el: HTMLElement) => {
  await act(async () => el.click());
};
const userAction = async (label: string, name = "existing") => {
  const trigger = document.querySelector<HTMLButtonElement>(`[aria-label="Actions for ${name}"]`)!;
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await click(
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (el) => el.textContent === label,
    )!,
  );
};
const open = async () => {
  await act(async () => root.render(h(AaaView)));
  await click(button("Users"));
  await click(button("Add user"));
};
const choose = (label: string, value: string) => chooseKit(new RegExp(`^${label}$`), value);
/** The receipt shown once a user is created (the add/edit form is a dialog too). */
const receipt = () =>
  [...document.querySelectorAll('[role="dialog"]')].find((el) =>
    el.textContent?.includes("User created"),
  );
const fill = async (label: string, value: string) => {
  const el = [...document.querySelectorAll("label")].find((node) =>
    node.textContent?.startsWith(label),
  )!;
  const input = (
    el.htmlFor ? document.getElementById(el.htmlFor) : el.querySelector("input")
  ) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const fillName = async () => {
  await fill("Name", "alice");
  await fill("Password", "New!234x");
};
test("shows the board's user columns and keeps Caller ID editable", async () => {
  await open();
  await click(button("Cancel"));
  const headers = [...document.querySelectorAll("th")].map((el) => el.textContent);
  expect(headers).not.toContain("Caller ID");
  expect(headers).toEqual([
    "Name",
    "Group",
    "Shared",
    "Total connected",
    "Last connection",
    "↓ Download",
    "↑ Upload",
    "Status",
    "Actions",
  ]);
  expect(document.querySelectorAll('[aria-label^="Actions for "]')).toHaveLength(2);
  expect(button("Edit")).toBeUndefined();
  expect(button("Duplicate")).toBeUndefined();
  await userAction("Edit");
  expect(document.body.textContent).toContain("Caller ID (MAC)");
});
test.each(["Disable", "Remove"])(
  "menu %s mutates only the selected user on the selected router",
  async (action) => {
    await open();
    await click(button("Cancel"));
    await userAction(action, "existing-copy");
    expect(postJson).toHaveBeenCalledExactlyOnceWith(
      `/api/aaa/${action === "Disable" ? "toggle" : "remove"}`,
      {
        device: "home",
        slug: "um-users",
        id: "existing-copy",
        ...(action === "Disable" ? { enable: false } : {}),
      },
    );
  },
);
test("loads same-router profiles only on add and submits the chosen profile with the user", async () => {
  await open();
  expect(api).toHaveBeenCalledWith(
    "/api/aaa/list/um-profiles?device=home",
    expect.any(AbortSignal),
  );
  await choose("Initial profile", "Monthly");
  expect(document.body.textContent).toContain("Validity: 30d");
  expect(document.body.textContent).toContain("starts on first authentication");
  await fillName();
  await click(button("Create user"));
  expect(postJson).toHaveBeenCalledExactlyOnceWith("/api/aaa/add", {
    device: "home",
    slug: "um-users",
    fields: { name: "alice", password: "New!234x", profile: "Monthly" },
  });
  expect(document.querySelector('[aria-label="Initial profile"]')).toBeNull();
  await userAction("Edit");
  expect(document.querySelector('[aria-label="Initial profile"]')).toBeNull();
});
test("supports no profile and resets choices when the router changes", async () => {
  await open();
  await choose("Initial profile", "Monthly");
  await choose("Router", "remote");
  expect(document.querySelector('[aria-label="Initial profile"]')).toBeNull();
  profileMode = "empty";
  await click(button("Add user"));
  expect(api).toHaveBeenCalledWith(
    "/api/aaa/list/um-profiles?device=remote",
    expect.any(AbortSignal),
  );
  expect(document.body.textContent).toContain("No profiles yet");
  await fillName();
  await click(button("Create user"));
  expect(postJson).toHaveBeenLastCalledWith("/api/aaa/add", {
    device: "remote",
    slug: "um-users",
    fields: { name: "alice", password: "New!234x" },
  });
});
test("shows profile load errors and retries without losing the user draft", async () => {
  profileMode = "error";
  await open();
  await fillName();
  expect(document.body.textContent).toContain("Device disconnected");
  expect(
    document.querySelector<HTMLButtonElement>('[aria-label="Initial profile"]')!.disabled,
  ).toBe(true);
  profileMode = "ok";
  await click(button("Retry profiles"));
  await choose("Initial profile", "Monthly");
  await click(button("Create user"));
  expect(postJson).toHaveBeenLastCalledWith(
    "/api/aaa/add",
    expect.objectContaining({
      fields: { name: "alice", password: "New!234x", profile: "Monthly" },
    }),
  );
});
test("partial success closes creation and preserves the actionable warning after refreshing users", async () => {
  await open();
  await choose("Initial profile", "Monthly");
  await fillName();
  vi.mocked(postJson).mockResolvedValue({
    ok: false,
    created: true,
    message: "User created; check Assignments, do not recreate.",
  });
  await click(button("Create user"));
  expect(document.querySelector('[aria-label="Initial profile"]')).toBeNull();
  expect(document.body.textContent).toContain("User created; check Assignments, do not recreate.");
  expect(postJson).toHaveBeenCalledTimes(1);
});

test("generates exactly eight cryptographically random characters with all four classes", () => {
  const secure = vi.spyOn(crypto, "getRandomValues");
  vi.spyOn(Math, "random").mockImplementation(() => {
    throw new Error("Not a password RNG");
  });
  for (let i = 0; i < 200; i++) {
    const password = generateUserPassword();
    expect(password).toHaveLength(8);
    expect(password).toMatch(/[A-Z]/);
    expect(password).toMatch(/[a-z]/);
    expect(password).toMatch(/[0-9]/);
    expect(password).toMatch(/[!@#$%&*+?-]/);
  }
  expect(secure).toHaveBeenCalled();
});

test("toggles password visibility without changing the value and hides it in every new draft", async () => {
  await open();
  await fillName();
  const input = () => document.querySelector<HTMLInputElement>('[autocomplete="new-password"]')!;
  expect(input().type).toBe("password");
  await click(document.querySelector('[aria-label="Show password"]')!);
  expect(input().type).toBe("text");
  expect(input().value).toBe("New!234x");
  expect(document.querySelector('[aria-label="Hide password"]')?.getAttribute("aria-pressed")).toBe(
    "true",
  );
  await click(document.querySelector('[aria-label="Generate 8-character password"]')!);
  const generated = input().value;
  expect(generated).toHaveLength(8);
  await click(document.querySelector('[aria-label="Hide password"]')!);
  expect(input().type).toBe("password");
  expect(input().value).toBe(generated);
  await click(document.querySelector('[aria-label="Show password"]')!);
  await click(button("Cancel"));
  await click(button("Add user"));
  expect(input().type).toBe("password");
  expect(input().value).toBe("");
  await click(document.querySelector('[aria-label="Show password"]')!);
  await userAction("Edit");
  expect(input().type).toBe("password");
  expect(input().value).toBe("");
  await click(document.querySelector('[aria-label="Show password"]')!);
  await userAction("Duplicate");
  expect(input().type).toBe("password");
  expect(input().value).toBe("");
  expect(postJson).not.toHaveBeenCalled();
});

test("generates in the input, shows the submitted credentials only after success, copies and clears on close", async () => {
  const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await open();
  await fillName();
  await click(document.querySelector('[aria-label="Generate 8-character password"]')!);
  const password = document.querySelector<HTMLInputElement>('[autocomplete="new-password"]')!.value;
  expect(password).toHaveLength(8);
  expect(receipt()).toBeUndefined();
  await choose("Initial profile", "Monthly");
  await click(button("Create user"));
  const dialog = receipt()!;
  expect(dialog.textContent).toContain("User created");
  expect(dialog.textContent).toContain("Monthly");
  expect(dialog.textContent).toContain("alice");
  expect(dialog.querySelector('[aria-label="Created user password"]')?.textContent).toBe(password);
  await click(dialog.querySelector('[aria-label="Copy password"]')!);
  expect(copy).toHaveBeenCalledExactlyOnceWith(password);
  expect(dialog.textContent).toContain("Copied!");
  await click([...dialog.querySelectorAll("button")].find((b) => b.textContent === "Done")!);
  expect(receipt()).toBeUndefined();
  expect(document.body.textContent).not.toContain(password);
  await click(button("Add user"));
  expect(document.querySelector<HTMLInputElement>('[autocomplete="new-password"]')!.value).toBe("");
});

test("keeps failed drafts, but shows credentials with a warning for confirmed creation and uncertain profile", async () => {
  await open();
  await fillName();
  await choose("Initial profile", "Monthly");
  vi.mocked(postJson).mockResolvedValueOnce({ ok: false, message: "User already exists" });
  await click(button("Create user"));
  expect(receipt()).toBeUndefined();
  expect(document.querySelector<HTMLInputElement>('[autocomplete="new-password"]')!.value).toBe(
    "New!234x",
  );
  vi.mocked(postJson).mockResolvedValueOnce({
    ok: false,
    created: true,
    message: "Check Assignments; do not recreate the user.",
  });
  await click(button("Create user"));
  const dialog = receipt()!;
  expect(dialog.textContent).toContain("New!234x");
  expect(dialog.textContent).toContain("Monthly · unconfirmed");
  expect(dialog.textContent).toContain("do not recreate");
  expect(document.querySelector('[autocomplete="new-password"]')).toBeNull();
  expect(postJson).toHaveBeenCalledTimes(2);
});

test("duplicates only editable non-secret settings and the single assigned profile into a new draft", async () => {
  await open();
  await click(button("Cancel"));
  await userAction("Duplicate");
  expect(postJson).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Settings copied from existing");
  expect(document.querySelector<HTMLInputElement>('[autocomplete="new-password"]')!.value).toBe("");
  await fill("Password", "Fresh!2x");
  await click(button("Create user"));
  expect(postJson).toHaveBeenCalledExactlyOnceWith("/api/aaa/add", {
    device: "home",
    slug: "um-users",
    fields: {
      name: "existing-copy-2",
      group: "default",
      "shared-users": "2",
      comment: "A template",
      disabled: "no",
      profile: "Monthly",
      password: "Fresh!2x",
    },
  });
});

test("does not silently pick one of multiple profiles or create a passwordless duplicate", async () => {
  assignments.push({ user: "existing", profile: "Other" });
  await open();
  await click(button("Cancel"));
  await userAction("Duplicate");
  expect(document.body.textContent).toContain("multiple profiles");
  await click(button("Create user"));
  expect(postJson).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Enter a name and password");
  await fill("Password", "Fresh!2x");
  await click(button("Create user"));
  expect(vi.mocked(postJson).mock.calls[0][1]).toMatchObject({
    fields: { name: "existing-copy-2" },
  });
  expect(vi.mocked(postJson).mock.calls[0][1]).not.toHaveProperty("fields.profile");
});

test("reports clipboard denial instead of claiming the password was copied", async () => {
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("Permission denied"));
  await open();
  await fillName();
  await click(button("Create user"));
  await click(document.querySelector('[aria-label="Copy password"]')!);
  expect(toast.error).toHaveBeenCalledWith("Couldn't copy. Select the text and copy it manually.");
  expect(receipt()?.textContent).not.toContain("Copied!");
});

test("ignores an old router's pending duplicate when the selected router changes", async () => {
  await open();
  await click(button("Cancel"));
  const original = vi.mocked(api).getMockImplementation()!;
  let resolve!: (value: unknown) => void;
  let signal: AbortSignal | undefined;
  vi.mocked(api).mockImplementation((path, abort) => {
    if (path.startsWith("/api/aaa/list/um-user-profiles")) {
      signal = abort;
      return new Promise((done) => {
        resolve = done;
      });
    }
    return original(path, abort);
  });
  await userAction("Duplicate");
  // The duplicate dialog holds focus, so switch routers with the closed picker's typeahead.
  await act(async () => {
    kitControl(/^Router$/).dispatchEvent(
      new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true }),
    );
  });
  expect(kitValue(/^Router$/)).toContain("remote");
  expect(signal?.aborted).toBe(true);
  await act(async () => resolve({ available: true, rows: assignments }));
  await click(button("Users"));
  expect(document.body.textContent).not.toContain("Settings copied");
  expect(document.querySelector('[autocomplete="new-password"]')).toBeNull();
  expect(postJson).not.toHaveBeenCalled();
});

test("keeps duplicate settings editable when profile lookup fails", async () => {
  await open();
  await click(button("Cancel"));
  const original = vi.mocked(api).getMockImplementation()!;
  vi.mocked(api).mockImplementation((path, signal) =>
    path.startsWith("/api/aaa/list/um-user-profiles")
      ? Promise.reject(new Error("Device disconnected"))
      : original(path, signal),
  );
  await userAction("Duplicate");
  expect(document.body.textContent).toContain("Profile assignments could not be read");
  expect(button("Create user").disabled).toBe(false);
  expect(document.querySelector<HTMLInputElement>('[autocomplete="new-password"]')!.value).toBe("");
});

test("edits the user's active service profile with a clear preview and an explicit save", async () => {
  await open();
  await click(button("Cancel"));
  await userAction("Edit");
  expect(document.querySelector('[aria-label="Service profile"]')?.textContent).toContain(
    "Keep current · Monthly",
  );
  expect(document.body.textContent).toContain("Current");
  await choose("Service profile", "10M-Standard");
  expect(document.body.textContent).toContain("Previous assignments and history are kept");
  expect(document.body.textContent).toContain("Existing connections may need to reconnect");
  expect(postJson).not.toHaveBeenCalled();
  await click(button("Save changes"));
  expect(postJson).toHaveBeenCalledExactlyOnceWith("/api/aaa/update", {
    device: "home",
    slug: "um-users",
    id: "existing",
    fields: {
      name: "existing",
      group: "default",
      "shared-users": "2",
      comment: "A template",
      disabled: "no",
      profile: "10M-Standard",
    },
  });
  expect(document.querySelector('[aria-label="Service profile"]')).toBeNull();
});

test("saving other user fields leaves profiles untouched and selecting the current one is a no-op", async () => {
  await open();
  await click(button("Cancel"));
  await userAction("Edit");
  await click(button("Save changes"));
  expect(vi.mocked(postJson).mock.calls[0][1]).not.toHaveProperty("fields.profile");
  await userAction("Edit");
  await choose("Service profile", "10M-Standard");
  await choose("Service profile", "Monthly");
  await click(button("Save changes"));
  expect(vi.mocked(postJson).mock.calls[1][1]).toHaveProperty("fields.profile", "");
});

test("profile lookup failure preserves editable user fields and retry restores the picker", async () => {
  profileMode = "error";
  await open();
  await click(button("Cancel"));
  await userAction("Edit");
  expect(
    document.querySelector<HTMLButtonElement>('[aria-label="Service profile"]')!.disabled,
  ).toBe(true);
  expect(button("Save changes").disabled).toBe(false);
  await fill("Comment", "Keep my draft");
  profileMode = "ok";
  await click(button("Retry profiles"));
  await choose("Service profile", "10M-Standard");
  await click(button("Save changes"));
  expect(vi.mocked(postJson).mock.calls[0][1]).toMatchObject({
    fields: { profile: "10M-Standard", comment: "Keep my draft" },
  });
});

test("no assignment and queued or expired assignments are not mislabeled as active", async () => {
  assignments = [];
  await open();
  await click(button("Cancel"));
  await userAction("Edit");
  expect(document.body.textContent).toContain("No active profile");
  await click(button("Cancel"));
  assignments = [
    { user: "existing", profile: "Monthly", state: "used" },
    { user: "existing", profile: "10M-Standard", state: "running" },
  ];
  await userAction("Edit");
  expect(document.body.textContent).toContain("No active profile");
  expect(document.body.textContent).toContain("2 assignments retained");
  await choose("Service profile", "10M-Standard");
  await click(button("Save changes"));
  expect(vi.mocked(postJson).mock.calls[0][1]).toHaveProperty("fields.profile", "10M-Standard");
});

test("ambiguous active profiles cannot be changed accidentally", async () => {
  assignments.push({ user: "existing", profile: "10M-Standard", state: "running-active" });
  await open();
  await click(button("Cancel"));
  await userAction("Edit");
  expect(document.body.textContent).toContain("Multiple active profiles");
  expect(
    document.querySelector<HTMLButtonElement>('[aria-label="Service profile"]')!.disabled,
  ).toBe(true);
  await click(button("Save changes"));
  expect(vi.mocked(postJson).mock.calls[0][1]).not.toHaveProperty("fields.profile");
});

test("partial edits refresh and close the draft without encouraging a blind replay", async () => {
  await open();
  await click(button("Cancel"));
  await userAction("Edit");
  await choose("Service profile", "10M-Standard");
  vi.mocked(postJson).mockResolvedValueOnce({
    ok: false,
    reviewRequired: true,
    message: "Save unconfirmed; check Assignments before retrying.",
  });
  await click(button("Save changes"));
  expect(document.querySelector('[aria-label="Service profile"]')).toBeNull();
  expect(document.body.textContent).toContain("Save unconfirmed; check Assignments");
  expect(postJson).toHaveBeenCalledTimes(1);
  expect(toast.success).not.toHaveBeenCalled();
});

test("changing routers aborts a pending edit-profile lookup and clears the draft", async () => {
  await open();
  await click(button("Cancel"));
  const original = vi.mocked(api).getMockImplementation()!;
  let resolve!: (value: unknown) => void;
  let signal: AbortSignal | undefined;
  vi.mocked(api).mockImplementation((path, abort) => {
    if (path.startsWith("/api/aaa/list/um-user-profiles")) {
      signal = abort;
      return new Promise((done) => {
        resolve = done;
      });
    }
    return original(path, abort);
  });
  await userAction("Edit");
  expect(
    document.querySelector<HTMLButtonElement>('[aria-label="Service profile"]')!.disabled,
  ).toBe(true);
  // The edit dialog holds focus, so switch routers with the closed picker's typeahead.
  await act(async () => {
    kitControl(/^Router$/).dispatchEvent(
      new KeyboardEvent("keydown", { key: "r", bubbles: true, cancelable: true }),
    );
  });
  expect(kitValue(/^Router$/)).toContain("remote");
  expect(signal?.aborted).toBe(true);
  await act(async () => resolve({ available: true, rows: assignments }));
  await click(button("Users"));
  expect(document.querySelector('[aria-label="Service profile"]')).toBeNull();
  expect(postJson).not.toHaveBeenCalled();
});
