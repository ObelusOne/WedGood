// Builds synthetic forwarded emails for the INTAKE-8 tests: made-up people at example.test, no
// real addresses or content. Plain text (optionally with an HTML alternative) and base64
// attachments in multipart/mixed, CRLF line ends, as mail clients send them.

export type EmlAttachment = {
  filename: string;
  type: string;
  bytes: Uint8Array;
  disposition?: "attachment" | "inline";
  contentId?: string;
};

export type EmlInput = {
  from: string;
  to: string;
  subject: string;
  text?: string;
  html?: string;
  messageId?: string;
  attachments?: EmlAttachment[];
  /** Extra raw header lines, for the spoofing tests. */
  extraHeaders?: string[];
};

const base64Lines = (bytes: Uint8Array) =>
  (
    Buffer.from(bytes)
      .toString("base64")
      .match(/.{1,76}/g) ?? []
  ).join("\r\n");

export function buildEml(input: EmlInput): Uint8Array {
  const boundary = "----=_Part_example_0001";
  const alt = "----=_Alt_example_0002";
  const head = [
    `From: ${input.from}`,
    `To: ${input.to}`,
    `Subject: ${input.subject}`,
    "Date: Fri, 01 Jan 2027 10:00:00 +0000",
    `Message-ID: <${input.messageId ?? `${Math.random().toString(36).slice(2)}@mail.example.test`}>`,
    ...(input.extraHeaders ?? []),
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ];
  const parts: string[] = [];
  if (input.text !== undefined && input.html !== undefined) {
    parts.push(
      [
        `Content-Type: multipart/alternative; boundary="${alt}"`,
        "",
        `--${alt}`,
        "Content-Type: text/plain; charset=utf-8",
        "Content-Transfer-Encoding: base64",
        "",
        base64Lines(new TextEncoder().encode(input.text)),
        `--${alt}`,
        "Content-Type: text/html; charset=utf-8",
        "Content-Transfer-Encoding: base64",
        "",
        base64Lines(new TextEncoder().encode(input.html)),
        `--${alt}--`,
      ].join("\r\n"),
    );
  } else if (input.text !== undefined || input.html !== undefined) {
    const isHtml = input.text === undefined;
    parts.push(
      [
        `Content-Type: text/${isHtml ? "html" : "plain"}; charset=utf-8`,
        "Content-Transfer-Encoding: base64",
        "",
        base64Lines(new TextEncoder().encode((isHtml ? input.html : input.text) ?? "")),
      ].join("\r\n"),
    );
  }
  for (const a of input.attachments ?? []) {
    parts.push(
      [
        `Content-Type: ${a.type}; name="${a.filename}"`,
        `Content-Disposition: ${a.disposition ?? "attachment"}; filename="${a.filename}"`,
        ...(a.contentId ? [`Content-ID: <${a.contentId}>`] : []),
        "Content-Transfer-Encoding: base64",
        "",
        base64Lines(a.bytes),
      ].join("\r\n"),
    );
  }
  const body = parts.map((p) => `--${boundary}\r\n${p}`).join("\r\n") + `\r\n--${boundary}--\r\n`;
  return new TextEncoder().encode(`${head.join("\r\n")}\r\n\r\n${body}`);
}

/** A forwarded message's text, the way Gmail writes it. */
export function gmailForward(original: { from: string; subject: string; body: string }): string {
  return [
    "Here's what the venue sent.",
    "",
    "---------- Forwarded message ---------",
    `From: ${original.from}`,
    "Date: Thu, 31 Dec 2026 at 09:12",
    `Subject: ${original.subject}`,
    "To: <couple@example.test>",
    "",
    original.body,
  ].join("\n");
}

/** A tiny valid PDF with one line of text. */
export function tinyPdf(text: string): Uint8Array {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
