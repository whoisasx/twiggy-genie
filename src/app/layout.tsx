import type { Metadata, Viewport } from "next";
import { Anek_Latin } from "next/font/google";
import "./globals.css";

// One family by an Indian foundry, drawn partly from street lettering. Its width axis gives narrow, heavy headings
// (see .sign in globals.css) and an ordinary width for reading.
const anek = Anek_Latin({ variable: "--font-anek", subsets: ["latin"], axes: ["wdth"] });

const description = "Order food by chatting, or from any AI assistant over MCP. Genie keeps to your budget, diet and allergies, and orders only after you say yes.";

export const metadata: Metadata = {
  metadataBase: new URL("https://twiggy-genie-ten-blue.vercel.app"),
  title: "Twiggy Genie",
  description,
  openGraph: { title: "Twiggy Genie", description, type: "website", siteName: "Twiggy Genie" },
};

export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f6c9cf" }, { media: "(prefers-color-scheme: dark)", color: "#1c2550" }],
  interactiveWidget: "resizes-content", // On Android the page shrinks above the keyboard, so the text box stays in view.
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${anek.variable} antialiased`}>
      <body>{children}</body>
    </html>
  );
}
