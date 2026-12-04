declare module "qrcode" {
  interface QRStringOptions {
    type?: "svg" | "utf8" | "terminal";
    margin?: number;
    errorCorrectionLevel?: "L" | "M" | "Q" | "H";
    width?: number;
  }
  const QRCode: {
    toString(text: string, options?: QRStringOptions): Promise<string>;
  };
  export default QRCode;
}
