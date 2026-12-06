import type { Metadata } from "next";
import { Inter } from "next/font/google";
import type { ReactNode } from "react";
import { defaultLocale, getMessages } from "@/lib/i18n";
import "./globals.css";

// latin-ext covers č, ć, š, ž, đ (Bosnian) and German umlauts (CLAUDE.md, rule 11).
const inter = Inter({ subsets: ["latin", "latin-ext"], variable: "--font-inter" });

const t = getMessages();

export const metadata: Metadata = {
  title: t.app.title,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang={defaultLocale} className={inter.variable}>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
