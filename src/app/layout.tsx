import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CRM CAS",
  description: "CRM del contact center (CAS) de Blue Medical",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
