import qrcode from "qrcode-generator";

/** Render locally so connection details never leave the browser. */
export function connectionQr(value: string) {
  try {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    return qr.createDataURL(5, 20);
  } catch {
    return null;
  }
}
