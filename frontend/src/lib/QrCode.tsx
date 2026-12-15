import { useEffect, useState } from "react";
import QRCode from "qrcode";

export default function QrCode({ text, size = 240, label = "QR code" }: { text: string; size?: number; label?: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let live = true;
    QRCode.toString(text, { type: "svg", margin: 4, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } })
      .then((s) => { if (live) setSvg(s); });
    return () => { live = false; };
  }, [text]);
  return <div className="qr-code-box" role="img" aria-label={label} data-qr-text={text} style={{ width: size, height: size, background: "#fff", display: "block", lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: svg.replace("<svg ", `<svg width="${size}" height="${size}" `) }} />;
}

export async function qrPngDataUrl(text: string, size = 600) {
  return QRCode.toDataURL(text, { width: size, margin: 4, errorCorrectionLevel: "M" });
}
