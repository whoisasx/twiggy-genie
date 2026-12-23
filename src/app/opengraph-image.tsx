import { ImageResponse } from "next/og";

export const alt = "Twiggy Genie: say what you want to eat, and get a bill to approve";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const INK = "#14351f";
const PEN = "#0e6b3a";
const STAMP = "#b3141a";

/** The picture a shared link shows: the headline beside a small cash memo. */
export default function Image() {
  const row = { display: "flex", justifyContent: "space-between", fontSize: 30, padding: "10px 0", borderBottom: "2px solid #b9d3b0" } as const;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "60px 70px", background: "#f4dc6b", color: INK }}>
        <div style={{ display: "flex", flexDirection: "column", width: 610 }}>
          <div style={{ display: "flex", fontSize: 34, fontWeight: 700, color: PEN }}>twiggy genie</div>
          <div style={{ display: "flex", flexDirection: "column", fontSize: 112, fontWeight: 900, lineHeight: 1, marginTop: 18, letterSpacing: -3 }}>
            <span>Bolo, kya</span>
            <span style={{ color: PEN }}>khaoge?</span>
          </div>
          <div style={{ display: "flex", fontSize: 32, marginTop: 28, lineHeight: 1.3 }}>Say what you feel like eating. Genie writes the bill and orders only after your yes.</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", width: 400, background: "#fffdf2", padding: "30px 34px", transform: "rotate(3deg)", boxShadow: `10px 10px 0 ${INK}` }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", color: PEN, borderBottom: `4px solid ${PEN}`, paddingBottom: 10 }}>
            <span style={{ fontSize: 38, fontWeight: 900 }}>Cash memo</span>
            <span style={{ fontSize: 22 }}>No. 114</span>
          </div>
          <div style={row}><span>1 x Pav Bhaji</span><span>114</span></div>
          <div style={{ ...row, color: "#3f5a43" }}><span>Delivery</span><span>0</span></div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 16 }}>
            <span style={{ fontSize: 30, fontWeight: 900 }}>TOTAL</span>
            <span style={{ fontSize: 72, fontWeight: 900 }}>Rs 114</span>
          </div>
          <div style={{ display: "flex", marginTop: 14 }}>
            <div style={{ display: "flex", border: `5px solid ${STAMP}`, color: STAMP, fontSize: 30, fontWeight: 900, padding: "2px 14px", transform: "rotate(-8deg)", letterSpacing: 3 }}>ORDERED</div>
          </div>
        </div>
      </div>
    ),
    size,
  );
}
