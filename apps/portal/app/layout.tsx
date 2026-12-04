import type { Metadata } from "next";
import { Geist } from "next/font/google";
import type { ReactNode } from "react";
import { defaultLocale, getMessages } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import "./globals.css";

// latin-ext covers č, ć, š, ž, đ (Bosnian) and German umlauts.
const geist = Geist({ subsets: ["latin", "latin-ext"], variable: "--font-sans" });

const t = getMessages();

export const metadata: Metadata = {
  title: t.app.title,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang={defaultLocale} className={cn("font-sans", geist.variable)}>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
