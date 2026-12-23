import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Twiggy Genie",
    short_name: "Twiggy",
    description: "Order food by chatting. Genie keeps to your budget, diet and allergies, and orders only after you say yes.",
    start_url: "/",
    display: "standalone",
    background_color: "#f4dc6b",
    theme_color: "#f4dc6b",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
    ],
  };
}
