import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Blue Medical · CRM CAS",
  description: "CRM del contact center (CAS) de Blue Medical",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className="h-full antialiased">
      <head>
        {/* Tipografía de la marca: Lato (300/400/700/900) e IBM Plex Mono para códigos. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Lato:wght@300;400;700;900&display=swap"
        />
      </head>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
