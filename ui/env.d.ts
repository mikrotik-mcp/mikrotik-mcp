/** Ambient declarations for the MCP App view bundles (handled by vite at build). */
declare module "*.css";

declare module "*.html?raw" {
  const source: string;
  export default source;
}
