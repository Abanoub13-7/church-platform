/** عينات ثنائية اصطناعية (ترويسات فقط) — لا محتوى حقيقي. */
const enc = new TextEncoder();
export function bytes(head: number[], total = head.length, tail = ''): Uint8Array {
  const t = enc.encode(tail);
  const out = new Uint8Array(Math.max(total, head.length + t.length));
  out.set(head, 0);
  out.set(t, head.length);
  return out;
}
export const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
export const PDF = () => bytes(ascii('%PDF-1.7\n'), 64);
export const PNG = () => bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 32);
export const JPG = () => bytes([0xff, 0xd8, 0xff, 0xe0], 32);
export const GIF = () => bytes(ascii('GIF89a'), 32);
export const WEBP = () => { const b = bytes(ascii('RIFF'), 32); b.set(ascii('WEBP'), 8); return b; };
export const OLE = () => bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 64);
export const DOCX = () => bytes([0x50, 0x4b, 0x03, 0x04], 64, '[Content_Types].xml word/document.xml');
export const XLSX = () => bytes([0x50, 0x4b, 0x03, 0x04], 64, '[Content_Types].xml xl/workbook.xml');
export const ZIP_OTHER = () => bytes([0x50, 0x4b, 0x03, 0x04], 64, 'META-INF/MANIFEST.MF');
export const EXE = () => bytes([0x4d, 0x5a, 0x90, 0x00], 64);
export const ELF = () => bytes([0x7f, 0x45, 0x4c, 0x46], 64);
export const SCRIPT = () => bytes(ascii('#!/bin/sh\n'), 32);
