import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import localFont from "next/font/local";
import { TooltipProvider } from "@/components/ui/tooltip";
import "./globals.css";

const generalSans = localFont({
  src: "./fonts/GeneralSans-Variable.woff2",
  variable: "--font-general-sans",
  weight: "200 700",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Orbit", template: "%s · Orbit" },
  description: "Orbit — your life, in motion. Plan responsibilities, goals, and time with balance.",
  applicationName: "Orbit",
  robots: { index: false, follow: false },
};

// Browser chrome color. Metadata can't read CSS variables, so this mirrors the
// --background token in globals.css; update both together.
export const viewport: Viewport = { themeColor: "#f6f6f4" };

// The CSP nonce only reaches scripts rendered per request, so no route may be prerendered:
// opt the whole app out of static shells and wait for the request.
export const instant = false;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  await connection();
  return (
    <html lang="en" className={`${generalSans.variable} antialiased`}>
      <body>
        <TooltipProvider>{children}</TooltipProvider>
      </body>
    </html>
  );
}
