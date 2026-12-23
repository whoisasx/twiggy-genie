import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Figtree } from "next/font/google";
import "./globals.css";

const heading = Bricolage_Grotesque({ variable: "--font-heading", subsets: ["latin"] });
const body = Figtree({ variable: "--font-body", subsets: ["latin"] });

const description = "Order food by chatting, or from any AI assistant over MCP. Genie keeps to your budget, diet and allergies, and orders only after you say yes.";

export const metadata: Metadata = {
  metadataBase: new URL("https://twiggy-genie-ten-blue.vercel.app"),
  title: "Twiggy Genie",
  description,
  openGraph: { title: "Twiggy Genie", description, type: "website", siteName: "Twiggy Genie" },
};

export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f4f7f3" }, { media: "(prefers-color-scheme: dark)", color: "#0f1411" }] };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${heading.variable} ${body.variable} antialiased`}>
      <body>{children}</body>
    </html>
  );
}
