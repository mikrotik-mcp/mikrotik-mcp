import type { Metadata } from "next";
import { homepage } from "../../package.json";

export const origin = new URL(process.env.SITE_URL || homepage).origin;
export const description =
  "Connect AI assistants to MikroTik RouterOS with an open-source MCP server. Install with Bun, inspect traffic over SSH and explore the dashboard and tool reference.";
const title = "MikroTik MCP Server for RouterOS | Setup, Tools and Guides";
const image = {
  url: "/brand/social-preview.png",
  width: 1280,
  height: 640,
  alt: "MikroTik MCP — Network operations, explained.",
};

export const siteMetadata: Metadata = {
  metadataBase: new URL(origin),
  title: { default: title, template: "%s | MikroTik MCP" },
  description,
  openGraph: {
    type: "website",
    siteName: "MikroTik MCP",
    title,
    description,
    images: [image],
  },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};
