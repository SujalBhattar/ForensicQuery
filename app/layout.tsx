import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ForensicQuery | Evidence, not assumptions",
  description: "An evidence intelligence workspace for searching fictional case files with traceable citations."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
