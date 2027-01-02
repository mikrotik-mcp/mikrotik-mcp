/**
 * MikroTik MCP — Observability dashboard (React).
 *
 * A React 19 single-page app served by the dashboard server on localhost. Talks
 * to the same origin: REST for history/analytics (`/api/stats`, `/api/events`,
 * `/api/meta`, `/api/devices`, `/api/config`, `/api/event/:id`) and a live
 * stream — a Bun-native WebSocket (`/api/stream`) with an automatic SSE
 * fallback (`/api/sse`) — for the real-time feed of every tool call the LLM
 * makes. Charts are hand-rolled SVG (no chart library). A `?token=` in the URL
 * is forwarded to every API call and the live stream when the server requires it.
 */
import { createRoot } from "react-dom/client";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { RouterProvider } from "@tanstack/react-router";
import { createDashboardRouter } from "./routing/router";
import "./tailwind.css";
import { installSurfaceLight } from "./app/surface-light";

gsap.registerPlugin(ScrollTrigger);
const router = createDashboardRouter();
const rootEl = document.getElementById("root");
if (rootEl) {
  const dispose = installSurfaceLight();
  import.meta.hot?.dispose(dispose);
  createRoot(rootEl).render(<RouterProvider router={router} />);
}
