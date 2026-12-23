import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** The home-screen icon: the logo's veg mark with a wisp, on cash-memo yellow. */
export default function Icon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#f4dc6b" }}>
        <svg width="130" height="130" viewBox="0 0 64 64">
          <rect x="12" y="12" width="40" height="40" fill="#fffdf2" stroke="#0e6b3a" strokeWidth="5" />
          <circle cx="32" cy="38" r="8" fill="#b3141a" />
          <path d="M32 29c-5-5 5-7 0-13" fill="none" stroke="#b3141a" strokeWidth="4" strokeLinecap="round" />
        </svg>
      </div>
    ),
    size,
  );
}
