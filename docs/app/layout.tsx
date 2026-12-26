import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { StaticProvider as RootProvider } from "./static-provider";
import { Inter, JetBrains_Mono, Manrope } from "next/font/google";
// Types
import type { ReactNode } from "react";
// Styles
import "./global.css";
export { siteMetadata as metadata } from "@root/lib/metadata";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const display = Manrope({ subsets: ["latin"], variable: "--font-manrope" });

const mono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains",
});

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${mono.variable} ${display.variable}`}
      suppressHydrationWarning
    >
      <body className="flex flex-col min-h-screen">
        <RootProvider
          theme={{
            enableColorScheme: true,
            enabled: true,
            enableSystem: true,
            defaultTheme: "light",
          }}
        >
          {children}
        </RootProvider>
        {process.env.VERCEL && process.env.PAGES_BUILD !== "1" && (
          <>
            <Analytics />
            <SpeedInsights />
          </>
        )}
      </body>
    </html>
  );
}
