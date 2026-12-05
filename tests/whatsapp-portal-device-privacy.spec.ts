/// <reference types="node" />
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterEach, expect, test, vi } from "vite-plus/test";

const form = readFileSync(
  new URL("../deployments/portal/crates/gateway/templates/login.html", import.meta.url),
  "utf8",
);
const script = form.slice(
  form.indexOf("function protectDeviceList("),
  form.indexOf("const alertsPanel ="),
);
const windows: Window[] = [];
const deviceList = (account: string, label: string) =>
  `<section class="devices" data-account="${account}"><p>${label}</p></section>`;

function openPage(remembered = true) {
  const win = new Window({ url: "https://portal.example/" });
  windows.push(win);
  win.document.body.innerHTML =
    deviceList("alice", "Old phone") +
    (remembered
      ? '<section id="network-alerts"><button id="toggle-alerts"></button><span id="alert-preference"></span><span id="network-state"></span><button id="renew-network"></button><a id="network-reopen"></a></section>'
      : "");
  Object.defineProperty(win.document, "hidden", { value: false, configurable: true });
  Object.defineProperty(win.navigator, "onLine", { value: true, configurable: true });
  let state = "current";
  const readPage = vi.fn(async () => new Response(deviceList("alice", "New phone")));
  const fetch = vi.fn((path: string) =>
    path === "/" ? readPage() : Promise.resolve(Response.json({ state })),
  );
  Object.defineProperty(win, "fetch", { value: fetch });
  const navigate = vi.spyOn(win.location, "replace").mockImplementation(() => {});
  win.eval(
    script +
      (remembered ? ';setUpNetworkAlerts(document.getElementById("network-alerts"), null);' : ""),
  );
  return {
    win,
    readPage,
    navigate,
    text: () => win.document.body.textContent,
    event: (name: string) => win.dispatchEvent(new win.Event(name)),
    signedOut: () => {
      state = "signed-out";
      win.dispatchEvent(new win.Event("online"));
    },
  };
}
afterEach(async () => {
  for (const win of windows.splice(0)) await win.happyDOM.close();
});

test("clears the device list when a visible remembered session signs out", async () => {
  const page = openPage();
  page.signedOut();
  await vi.waitFor(() => expect(page.win.document.querySelector(".devices")).toBeNull());
  expect(page.text()).not.toContain("Old phone");
  expect(page.readPage).not.toHaveBeenCalled();
});

test("restores only a newly authorized same-account list after a tab switch", async () => {
  const page = openPage();
  page.event("blur");
  expect(page.text()).not.toContain("Old phone");
  page.event("focus");
  await vi.waitFor(() => expect(page.text()).toContain("New phone"));
  expect(page.navigate).not.toHaveBeenCalled();
  expect(page.readPage).toHaveBeenCalledOnce();
});

test("another account restored from browser history navigates instead of mixing device lists", async () => {
  const page = openPage();
  page.readPage.mockResolvedValue(new Response(deviceList("bob", "Bob's phone")));
  page.event("pagehide");
  const back = new page.win.Event("pageshow");
  Object.defineProperty(back, "persisted", { value: true });
  page.win.dispatchEvent(back);
  await vi.waitFor(() => expect(page.navigate).toHaveBeenCalledWith("/"));
  expect(page.text()).not.toContain("Old phone");
  expect(page.text()).not.toContain("Bob's phone");
});

test("temporary receipts cannot recover the list by shared IP", async () => {
  const page = openPage(false);
  page.event("blur");
  page.event("focus");
  expect(page.win.document.querySelector(".devices")).toBeNull();
  expect(page.readPage).not.toHaveBeenCalled();
});

test("a late restore cannot put rows back after sign-out", async () => {
  const page = openPage();
  let complete!: (response: Response) => void;
  page.readPage.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  page.event("blur");
  page.event("focus");
  page.signedOut();
  await vi.waitFor(() => expect(page.win.document.querySelector(".devices")).toBeNull());
  complete(new Response(deviceList("alice", "Old phone")));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(page.text()).not.toContain("Old phone");
  expect(page.navigate).not.toHaveBeenCalled();
});
