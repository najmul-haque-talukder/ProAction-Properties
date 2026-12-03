const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');

function wrapText(text, maxChars = 88) {
  const lines = [];
  for (const para of String(text || '').split(/\r?\n/)) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const w of words) {
      if ((current + ' ' + w).trim().length > maxChars) {
        if (current) lines.push(current);
        current = w;
      } else {
        current = current ? `${current} ${w}` : w;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

async function generateSignedPdf({
  sourcePdfBuffer = null,
  title,
  agreementType,
  agreementBody = '',
  signerName,
  signerEmail,
  signedAt,
  signerIp,
  signerUserAgent,
  documentSha256,
  consentText,
  signaturePngBuffer,
  requestId
}) {
  let pdfDoc;
  if (sourcePdfBuffer) {
    try {
      pdfDoc = await PDFDocument.load(sourcePdfBuffer);
    } catch {
      pdfDoc = await PDFDocument.create();
    }
  } else {
    pdfDoc = await PDFDocument.create();
  }

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // If no existing pages (text-based agreement or non-PDF attachment), render agreement pages first
  if (pdfDoc.getPageCount() === 0) {
    let page = pdfDoc.addPage([612, 792]);
    let y = 740;
    page.drawText('PROACTION PROPERTIES', { x: 50, y, size: 11, font: fontBold, color: rgb(0.36, 0.24, 0.96) });
    y -= 22;
    page.drawText(String(title || agreementType), { x: 50, y, size: 17, font: fontBold, color: rgb(0.09, 0.07, 0.17) });
    y -= 18;
    page.drawText(`Agreement Type: ${agreementType}`, { x: 50, y, size: 10.5, font: fontRegular, color: rgb(0.35, 0.35, 0.45) });
    y -= 24;

    const bodyLines = wrapText(agreementBody || 'Agreement executed electronically via ProAction Properties CRM.', 86);
    for (const line of bodyLines) {
      if (y < 70) {
        page = pdfDoc.addPage([612, 792]);
        y = 740;
      }
      page.drawText(line, { x: 50, y, size: 10.5, font: fontRegular, color: rgb(0.12, 0.12, 0.18) });
      y -= 15;
    }
  }

  // Append Certificate of Electronic Signature & Embedded Signature Page
  const certPage = pdfDoc.addPage([612, 792]);
  let cy = 740;

  certPage.drawRectangle({
    x: 42,
    y: 685,
    width: 528,
    height: 70,
    color: rgb(0.95, 0.94, 1),
    borderColor: rgb(0.36, 0.24, 0.96),
    borderWidth: 1
  });

  certPage.drawText('CERTIFICATE OF ELECTRONIC SIGNATURE', {
    x: 56,
    y: 728,
    size: 14,
    font: fontBold,
    color: rgb(0.36, 0.24, 0.96)
  });
  certPage.drawText(`Document: ${title} (${agreementType})`, {
    x: 56,
    y: 708,
    size: 10,
    font: fontRegular,
    color: rgb(0.15, 0.14, 0.25)
  });
  certPage.drawText(`Signature Request ID: ${requestId}`, {
    x: 56,
    y: 694,
    size: 9,
    font: fontRegular,
    color: rgb(0.4, 0.4, 0.5)
  });

  cy = 650;
  certPage.drawText('Signer Verification & Execution Details', { x: 50, y: cy, size: 12, font: fontBold, color: rgb(0.1, 0.1, 0.18) });
  cy -= 20;

  const details = [
    `Signer Name: ${signerName}`,
    `Signer Email: ${signerEmail}`,
    `Signed Timestamp (UTC): ${signedAt}`,
    `Signer IP Address: ${signerIp || 'Recorded'}`,
    `User Agent: ${String(signerUserAgent || '').slice(0, 82)}`,
    `Source Document SHA-256: ${documentSha256}`
  ];
  for (const row of details) {
    certPage.drawText(row, { x: 50, y: cy, size: 9.5, font: fontRegular, color: rgb(0.2, 0.2, 0.28) });
    cy -= 16;
  }

  cy -= 8;
  certPage.drawText('Electronic Consent Record', { x: 50, y: cy, size: 11, font: fontBold, color: rgb(0.1, 0.1, 0.18) });
  cy -= 16;
  for (const line of wrapText(consentText, 90)) {
    certPage.drawText(line, { x: 50, y: cy, size: 9, font: fontRegular, color: rgb(0.28, 0.28, 0.36) });
    cy -= 13;
  }

  cy -= 18;
  certPage.drawText('Captured Electronic Signature:', { x: 50, y: cy, size: 11, font: fontBold, color: rgb(0.1, 0.1, 0.18) });
  cy -= 125;

  certPage.drawRectangle({
    x: 50,
    y: cy,
    width: 320,
    height: 110,
    borderColor: rgb(0.75, 0.74, 0.85),
    borderWidth: 1,
    color: rgb(1, 1, 1)
  });

  if (signaturePngBuffer) {
    const pngImg = await pdfDoc.embedPng(signaturePngBuffer);
    const dims = pngImg.scaleToFit(290, 90);
    certPage.drawImage(pngImg, {
      x: 65,
      y: cy + 10,
      width: dims.width,
      height: dims.height
    });
  }

  certPage.drawText(`Signed by ${signerName} on ${signedAt}`, {
    x: 50,
    y: cy - 18,
    size: 9,
    font: fontRegular,
    color: rgb(0.3, 0.3, 0.4)
  });

  return Buffer.from(await pdfDoc.save());
}

module.exports = { generateSignedPdf };
