/**
 * The printable counter kit: an A5 table stand in English, the same in
 * Spanish, and an A4 sheet of six round stickers (70 mm) for tables, doors
 * and the till. Plain HTML + the QR's SVG markup, printed from a hidden frame
 * (ProviderQrCard) or saved as PDF from the browser's print dialog.
 *
 * Copy follows the playbook: one reason to scan ("save on what you already
 * buy here"), the business's own name, and nothing else to read.
 */
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface CounterKitInput {
  businessName: string;
  /** The QR's <svg> markup (QRCodeSVG serialized). */
  qrSvg: string;
  /** Shown small under the code, e.g. "everysub.net · code CAFE12". */
  footer: string;
  /** Optional line such as "Save 20%". */
  offerEn?: string;
  offerEs?: string;
}

export function counterKitHtml(k: CounterKitInput): string {
  const name = esc(k.businessName);
  const stand = (lang: "en" | "es") => {
    const head = lang === "en" ? "Come here often?" : "¿Vienes seguido?";
    const lead = lang === "en"
      ? (k.offerEn ? esc(k.offerEn) : "Subscribe and pay less than one visit at a time.")
      : (k.offerEs ? esc(k.offerEs) : "Suscríbete y paga menos que por visita.");
    const cta = lang === "en" ? "Scan to see our plans" : "Escanea para ver nuestros planes";
    const how = lang === "en"
      ? "Pay once by card, PayPal, Tigo Money or bank transfer · show the QR in the app"
      : "Paga una vez con tarjeta, PayPal, Tigo Money o transferencia · muestra el QR en la app";
    return `<section class="a5">
      <div class="brand">${name}</div>
      <h1>${head}</h1>
      <p class="lead">${lead}</p>
      <div class="qr">${k.qrSvg}</div>
      <p class="cta">${cta}</p>
      <p class="how">${how}</p>
      <p class="foot">${esc(k.footer)}</p>
    </section>`;
  };
  const sticker = `<div class="sticker"><div class="s-qr">${k.qrSvg}</div><div class="s-txt">${name}<br/><b>Scan · Escanea</b></div></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${name} · counter kit</title><style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Inter, Arial, sans-serif; color: #111; }
    .a5 { width: 148mm; height: 210mm; padding: 14mm 12mm; display: flex; flex-direction: column; align-items: center; text-align: center; page-break-after: always; break-after: page; }
    .brand { font-size: 13pt; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: #ff5a1f; }
    h1 { margin: 8mm 0 3mm; font-size: 30pt; line-height: 1.05; }
    .lead { margin: 0 0 8mm; font-size: 15pt; }
    .qr svg { width: 80mm; height: 80mm; }
    .cta { margin: 6mm 0 2mm; font-size: 16pt; font-weight: 700; }
    .how { margin: 0; font-size: 10pt; color: #444; max-width: 110mm; }
    .foot { margin-top: auto; font-size: 10pt; color: #666; }
    .sheet { width: 210mm; height: 297mm; padding: 12mm; display: grid; grid-template-columns: repeat(2, 1fr); grid-auto-rows: 88mm; gap: 4mm; justify-items: center; align-items: center; }
    .sticker { width: 76mm; height: 76mm; border: 0.3mm dashed #bbb; border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
    .s-qr svg { width: 44mm; height: 44mm; }
    .s-txt { margin-top: 2mm; font-size: 9pt; line-height: 1.25; }
    @page { margin: 0; }
    @page a5 { size: A5; }
    @media print { .a5 { page: a5; } }
  </style></head><body>
    ${stand("en")}
    ${stand("es")}
    <section class="sheet">${sticker.repeat(6)}</section>
  </body></html>`;
}

/** Prints HTML from a hidden frame (a new tab would meet the popup blocker). */
export function printHtml(html: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;";
  frame.srcdoc = html;
  frame.onload = () => {
    const win = frame.contentWindow;
    if (!win) return;
    win.onafterprint = () => frame.remove();
    win.focus();
    win.print();
  };
  document.body.appendChild(frame);
}
