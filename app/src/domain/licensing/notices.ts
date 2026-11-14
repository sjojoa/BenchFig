import { z } from "zod";
import { sha256 } from "../assets/svgFingerprint";
import { containsFullMitNotice } from "./mitTerms";

export const NOTICE_LIMITS = Object.freeze({ count: 8, textBytes: 24_000, assetBytes: 80_000, projectBytes: 256_000 });

/** Portable inert text. A checksum establishes integrity, never licensing authority. */
export const licenseNoticeSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/),
  text: z.string().min(1).max(NOTICE_LIMITS.textBytes),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict().superRefine((notice, context) => {
  if (new TextEncoder().encode(notice.text).length > NOTICE_LIMITS.textBytes || sha256(notice.text) !== notice.sha256)
    context.addIssue({ code: "custom", message: "License notice exceeds its budget or has an invalid checksum." });
});

export const licenseNoticesSchema = z.array(licenseNoticeSchema).max(NOTICE_LIMITS.count).superRefine((notices, context) => {
  if (new Set(notices.map(notice => notice.id)).size !== notices.length ||
      notices.reduce((sum, notice) => sum + new TextEncoder().encode(notice.text).length, 0) > NOTICE_LIMITS.assetBytes)
    context.addIssue({ code: "custom", message: "License notices contain duplicate IDs or exceed the asset budget." });
});
export type LicenseNotice = z.infer<typeof licenseNoticeSchema>;

export function hasMitPermissionNotice(notices: readonly LicenseNotice[]): boolean {
  return notices.some(notice => containsFullMitNotice(notice.text) && sha256(notice.text) === notice.sha256);
}
