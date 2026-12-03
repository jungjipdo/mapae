import QRCode from 'qrcode';

/**
 * Generates an inline SVG QR code locally (zero external CDN requests) for mobile pairing & pass approval.
 */
export async function generateQrDataUrl(text: string, darkColor = '#101216', lightColor = '#ffffff'): Promise<string> {
  return QRCode.toDataURL(text, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 220,
    color: {
      dark: darkColor,
      light: lightColor,
    },
  });
}
