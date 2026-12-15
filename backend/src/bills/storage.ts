import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { SUPPORTED_BILL_EXTENSIONS, type SupportedBillExtension } from "./constants.js";

export interface SavedBillUpload {
  storagePath: string;
  sha256: string;
  fileSizeBytes: number;
  extension: SupportedBillExtension;
  safeOriginalName: string;
}

/** Validates extension and magic bytes before saving an uploaded bill into UPLOAD_DIR using a UUID filename. */
export async function saveUploadedBillFile(options: {
  uploadDir: string;
  originalFileName: string;
  buffer: Buffer;
  maxBytes: number;
}): Promise<SavedBillUpload> {
  const { uploadDir, originalFileName, buffer, maxBytes } = options;

  if (buffer.length === 0) {
    throw new BillUploadError(400, "Uploaded file is empty.");
  }
  if (buffer.length > maxBytes) {
    throw new BillUploadError(413, "File exceeds the 20 MB maximum upload limit.");
  }

  const baseName = path.basename(originalFileName || "bill.csv").replace(/[^\w.\- ]+/g, "_");
  const ext = path.extname(baseName).toLowerCase() as SupportedBillExtension;
  if (!(SUPPORTED_BILL_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new BillUploadError(
      400,
      "Unsupported file type. Upload a PDF, XLSX, XLS, CSV, or ODS bill.",
    );
  }

  validateFileMagicBytes(ext, buffer);

  const resolvedDir = path.resolve(uploadDir);
  await mkdir(resolvedDir, { recursive: true });

  const safeDiskName = `${randomUUID()}${ext}`;
  const fullPath = path.resolve(resolvedDir, safeDiskName);
  if (!fullPath.startsWith(resolvedDir + path.sep) && fullPath !== resolvedDir) {
    throw new BillUploadError(400, "Invalid upload destination.");
  }

  await writeFile(fullPath, buffer);
  const sha256 = createHash("sha256").update(buffer).digest("hex");

  return {
    storagePath: fullPath,
    sha256,
    fileSizeBytes: buffer.length,
    extension: ext,
    safeOriginalName: baseName,
  };
}

/** Reads a previously persisted upload from disk, ensuring it stays confined inside uploadDir. */
export async function readStoredBillFile(uploadDir: string, storagePath: string): Promise<Buffer> {
  const resolvedDir = path.resolve(uploadDir);
  const resolvedFile = path.resolve(storagePath);
  if (!resolvedFile.startsWith(resolvedDir + path.sep)) {
    throw new BillUploadError(403, "Invalid bill storage path.");
  }
  return readFile(resolvedFile);
}

function validateFileMagicBytes(ext: SupportedBillExtension, buffer: Buffer): void {
  if (ext === ".pdf") {
    const header = buffer.subarray(0, 5).toString("ascii");
    if (header !== "%PDF-") {
      throw new BillUploadError(400, "File does not have a valid PDF signature.");
    }
    return;
  }

  if (ext === ".xlsx" || ext === ".ods") {
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      throw new BillUploadError(
        400,
        `File does not have a valid ${ext.toUpperCase()} archive signature.`,
      );
    }
    return;
  }

  if (ext === ".csv") {
    if (buffer.includes(0x00)) {
      throw new BillUploadError(400, "CSV file contains binary NUL bytes.");
    }
  }
}

export class BillUploadError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
