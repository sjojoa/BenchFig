export interface LicensePolicy {
  attributionRequired: boolean;
  noticeRequired: boolean;
  shareAlike: boolean;
  admitted: boolean;
}

/** Exact reviewed IDs only. Imported flags never define the license's obligations. */
export const licensePolicies: Readonly<Record<string, LicensePolicy>> = Object.freeze({
  "CC0-1.0": { attributionRequired: false, noticeRequired: false, shareAlike: false, admitted: true },
  "Public-Domain": { attributionRequired: false, noticeRequired: false, shareAlike: false, admitted: true },
  "CC-BY-3.0": { attributionRequired: true, noticeRequired: false, shareAlike: false, admitted: true },
  "CC-BY-4.0": { attributionRequired: true, noticeRequired: false, shareAlike: false, admitted: true },
  "MIT": { attributionRequired: false, noticeRequired: true, shareAlike: false, admitted: true },
  "CC-BY-SA-4.0": { attributionRequired: true, noticeRequired: false, shareAlike: true, admitted: true },
});
export function getLicensePolicy(id: string): LicensePolicy | undefined {
  return Object.hasOwn(licensePolicies, id) ? licensePolicies[id] : undefined;
}
