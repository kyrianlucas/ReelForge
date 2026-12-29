import type { Metadata, Viewport } from "next";
import { Archivo, Hanken_Grotesk } from "next/font/google";
import type { ReactNode } from "react";
import { SiteFooter } from "@/components/site-footer";
import "./globals.css";

const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo" });
const hanken = Hanken_Grotesk({ subsets: ["latin"], variable: "--font-hanken" });

export const metadata: Metadata = {
  title: { default: "ReelForge: AI video and image studio", template: "%s | ReelForge" },
  description: "Turn words and stills into cinematic images and video, with the exact price shown before every take.",
};

export const viewport: Viewport = { themeColor: "#0b1210" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${archivo.variable} ${hanken.variable}`}>
      <body>
        {children}
        <SiteFooter />
      </body>
    </html>
  );
}
