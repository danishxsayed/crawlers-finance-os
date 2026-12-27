import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Finance OS · Crawlers Technologies",
  description: "Internal finance & project management",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body>{children}</body>
    </html>
  );
}
