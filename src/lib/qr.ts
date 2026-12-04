import QRCode from "qrcode";

/**
 * Render text to an inline SVG QR code (string). SVG keeps it CSP-safe — no canvas, no data: image,
 * no external request. Returns an empty string on failure so callers can fall back to plain text.
 */
export async function qrSvg(text: string): Promise<string> {
  try {
    return await QRCode.toString(text, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  } catch {
    return "";
  }
}
