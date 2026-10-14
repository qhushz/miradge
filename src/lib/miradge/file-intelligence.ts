export type ExtractDocumentOptions = {
  maxChars?: number;
};

type PdfTextItem = {
  str?: string;
  hasEOL?: boolean;
};

type PdfPage = {
  getTextContent(): Promise<{ items: unknown[] }>;
  cleanup?: () => void;
};

type PdfDocument = {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPage>;
  destroy?: () => Promise<void>;
};

type PdfJsModule = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(options: {
    data: Uint8Array;
    isEvalSupported: boolean;
    enableXfa: boolean;
  }): { promise: Promise<PdfDocument> };
};

type MammothModule = {
  extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string; messages?: unknown[] }>;
};

type SheetJsModule = {
  read(data: ArrayBuffer, options?: Record<string, unknown>): {
    SheetNames: string[];
    Sheets: Record<string, unknown>;
  };
  utils: {
    sheet_to_csv(sheet: unknown, options?: Record<string, unknown>): string;
  };
};

const TEXT_EXTENSIONS = new Set([
  "txt", "md", "markdown", "csv", "tsv", "json", "xml", "html", "htm",
  "css", "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "java", "go", "rs",
  "c", "cpp", "h", "hpp", "sql", "yaml", "yml", "toml", "sh", "log",
]);
const DOCUMENT_EXTENSIONS = new Set([
  "pdf", "docx", "xlsx", "xls", "xlsm", "ods",
]);
const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
const MAX_TEXT_FILE_BYTES = 3 * 1024 * 1024;
const MAX_PDF_PAGES = 80;
const MAX_WORKBOOK_SHEETS = 8;
const MAX_WORKSHEET_CHARS = 100_000;

let pdfJsPromise: Promise<PdfJsModule> | null = null;
let mammothPromise: Promise<MammothModule> | null = null;
let sheetJsPromise: Promise<SheetJsModule> | null = null;

function extensionOf(file: File): string {
  const name = file.name.toLowerCase();
  const index = name.lastIndexOf(".");
  return index >= 0 ? name.slice(index + 1) : "";
}

export function isSupportedDocumentFile(file: File): boolean {
  const extension = extensionOf(file);
  return TEXT_EXTENSIONS.has(extension) ||
    DOCUMENT_EXTENSIONS.has(extension) ||
    file.type.startsWith("text/");
}

function limitedText(value: string, maxChars: number): string {
  const cleaned = value.replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim();
  if (cleaned.length <= maxChars) return cleaned;
  return cleaned.slice(0, maxChars) +
    "\n\n[Content truncated by MIRADGE to stay within the context limit.]";
}

async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = (async () => {
      // Loaded only when a PDF is attached. This avoids bloating the initial
      // app bundle and keeps ordinary text/chat file imports offline-capable.
      const moduleUrl = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.3.289/build/pdf.mjs";
      const loaded = await import(/* @vite-ignore */ moduleUrl) as Partial<PdfJsModule>;
      if (!loaded.getDocument || !loaded.GlobalWorkerOptions) {
        throw new Error("MIRADGE couldn't load the PDF text reader. Retry after reconnecting.");
      }
      loaded.GlobalWorkerOptions.workerSrc =
        "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.3.289/build/pdf.worker.mjs";
      return loaded as PdfJsModule;
    })().catch((error) => {
      pdfJsPromise = null;
      throw error;
    });
  }
  return pdfJsPromise;
}

async function extractPdf(file: File, maxChars: number): Promise<string> {
  if (file.size > MAX_DOCUMENT_BYTES) {
    throw new Error("PDF files are limited to 15 MB for text extraction.");
  }

  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const documentTask = pdfjs.getDocument({
    data,
    isEvalSupported: false,
    enableXfa: false,
  });

  const document = await documentTask.promise;
  const pagesToRead = Math.min(document.numPages, MAX_PDF_PAGES);
  const sections: string[] = [];

  try {
    for (let pageNumber = 1; pageNumber <= pagesToRead; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const items = textContent.items as PdfTextItem[];
      const pageText = items
        .map((item) => String(item.str ?? "") + (item.hasEOL ? "\n" : " "))
        .join("")
        .replace(/[ \t]+\n/g, "\n")
        .trim();
      if (pageText) sections.push("PAGE " + pageNumber + "\n" + pageText);
      page.cleanup?.();

      if (sections.join("\n\n").length >= maxChars) break;
    }
  } finally {
    await document.destroy?.();
  }

  let extracted = sections.join("\n\n").trim();
  if (!extracted) {
    throw new Error(
      "This PDF has no selectable text. Scanned/image-only PDFs need OCR, which MIRADGE doesn't provide in this reader yet.",
    );
  }
  if (document.numPages > pagesToRead) {
    extracted += "\n\n[Only the first " + pagesToRead + " of " + document.numPages + " pages were extracted.]";
  }
  return limitedText(extracted, maxChars);
}

async function loadMammoth(): Promise<MammothModule> {
  if (!mammothPromise) {
    mammothPromise = new Promise<MammothModule>((resolve, reject) => {
      const existing = (window as Window & { mammoth?: MammothModule }).mammoth;
      if (existing) {
        resolve(existing);
        return;
      }

      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/mammoth@1.10.0/mammoth.browser.min.js";
      script.async = true;
      script.crossOrigin = "anonymous";
      script.onload = () => {
        const loaded = (window as Window & { mammoth?: MammothModule }).mammoth;
        if (loaded?.extractRawText) resolve(loaded);
        else reject(new Error("MIRADGE couldn't initialize the Word document reader."));
      };
      script.onerror = () => reject(new Error("MIRADGE couldn't load the Word document reader. Check your connection and retry."));
      document.head.appendChild(script);
    }).catch((error) => {
      mammothPromise = null;
      throw error;
    });
  }
  return mammothPromise;
}

async function extractDocx(file: File, maxChars: number): Promise<string> {
  if (file.size > MAX_DOCUMENT_BYTES) {
    throw new Error("Word documents are limited to 15 MB for text extraction.");
  }
  const mammoth = await loadMammoth();
  const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  const text = limitedText(result.value ?? "", maxChars);
  if (!text) throw new Error("MIRADGE couldn't find readable text in that Word document.");
  return text;
}

async function loadSheetJs(): Promise<SheetJsModule> {
  if (!sheetJsPromise) {
    sheetJsPromise = (async () => {
      // The vendor's official ESM build supports ArrayBuffer inputs in browsers.
      const moduleUrl = "https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs";
      const loaded = await import(/* @vite-ignore */ moduleUrl) as Partial<SheetJsModule>;
      if (!loaded.read || !loaded.utils?.sheet_to_csv) {
        throw new Error("MIRADGE couldn't load the spreadsheet reader. Retry after reconnecting.");
      }
      return loaded as SheetJsModule;
    })().catch((error) => {
      sheetJsPromise = null;
      throw error;
    });
  }
  return sheetJsPromise;
}

async function extractSpreadsheet(file: File, maxChars: number): Promise<string> {
  if (file.size > MAX_DOCUMENT_BYTES) {
    throw new Error("Spreadsheet files are limited to 15 MB for text extraction.");
  }

  const XLSX = await loadSheetJs();
  const workbook = XLSX.read(await file.arrayBuffer(), {
    type: "array",
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
  });

  const sheetNames = workbook.SheetNames.slice(0, MAX_WORKBOOK_SHEETS);
  const parts: string[] = [];
  let remaining = maxChars;

  for (const name of sheetNames) {
    if (remaining <= 0) break;
    const csv = XLSX.utils.sheet_to_csv(workbook.Sheets[name], { blankrows: false });
    const content = limitedText(csv, Math.min(MAX_WORKSHEET_CHARS, remaining));
    if (content) {
      const section = "SHEET: " + name + "\n" + content;
      parts.push(section);
      remaining -= section.length + 2;
    }
  }

  let extracted = parts.join("\n\n");
  if (workbook.SheetNames.length > sheetNames.length) {
    extracted += "\n\n[Only the first " + sheetNames.length + " of " + workbook.SheetNames.length + " sheets were extracted.]";
  }
  if (!extracted.trim()) throw new Error("MIRADGE couldn't find readable cells in that spreadsheet.");
  return limitedText(extracted, maxChars);
}

export async function extractDocumentText(
  file: File,
  options: ExtractDocumentOptions = {},
): Promise<string> {
  const extension = extensionOf(file);
  const maxChars = Math.min(Math.max(options.maxChars ?? 180_000, 1_000), 1_200_000);

  if (!isSupportedDocumentFile(file)) {
    throw new Error("Supported files: text/code, PDF, Word (.docx), and Excel/ODS spreadsheets.");
  }

  if (TEXT_EXTENSIONS.has(extension) || file.type.startsWith("text/")) {
    if (file.size > MAX_TEXT_FILE_BYTES) {
      throw new Error("Readable text files are limited to 3 MB.");
    }
    return limitedText(await file.text(), maxChars);
  }

  if (extension === "pdf") return extractPdf(file, maxChars);
  if (extension === "docx") return extractDocx(file, maxChars);
  if (["xlsx", "xls", "xlsm", "ods"].includes(extension)) {
    return extractSpreadsheet(file, maxChars);
  }

  throw new Error("MIRADGE couldn't identify a reader for this file format.");
}
