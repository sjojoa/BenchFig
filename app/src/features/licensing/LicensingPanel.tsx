import { uiText } from "../../i18n/runtime";
import { assetTitle } from '../../i18n/assetNames';
import { useAssetNames } from '../../i18n/useAssetNames';
import { FileCheck2, FileDown, Link2 } from "lucide-react";
import { useMemo } from "react";
import type { ProjectAsset } from "../../domain/assets/schema";
import { getUsedAssets, checkPublication } from "../../domain/licensing/attribution";
import { getLicensePolicy } from "../../domain/licensing/licensePolicies";
import type { OpenBioFigureProject } from "../../domain/project/schema";
import { t, type Locale } from "../../i18n/messages";

interface LicensingPanelProps {
  project: OpenBioFigureProject;
  onDownload: (format: "markdown" | "text") => void;
  locale: Locale;
}

function creditLine(asset: ProjectAsset, locale: Locale) {
  const policy = getLicensePolicy(asset.license.id);
  if (!policy)
    return t(locale, "licenseUnknown");
  if (policy.attributionRequired) return `${t(locale, "creditLabel")}: ${asset.attribution.text}`;
  // Public-domain structure data still asks for the entry's paper to be cited.
  return asset.category === "Structures" ? `${t(locale, "citeLabel")}: ${asset.attribution.text}` : t(locale, "noCreditRequired");
}

export function LicensingPanel({ project, onDownload, locale }: LicensingPanelProps) {
  useAssetNames(project.assets.length > 0);
  const assets = useMemo(() => getUsedAssets(project), [project]);
  const publication = useMemo(() => checkPublication(project), [project]);
  if (!assets.length)
    return (
      <div className="empty-state compact">
        <FileCheck2 />
        <p>{t(locale, "placeDrawingLicensing")}</p>
      </div>
    );

  return (
    <div className="licensing-panel">
      {publication.requiresLicenseReview && <><p role="status">{t(locale, "shareAlikeReview")}</p><p>{t(locale, "shareAlikeGuidance")}</p></>}
      {assets.map((asset) => (
        <article className="credit-card" key={asset.id}>
          <div>
            <strong>{assetTitle(asset, locale)}</strong>
            <span>{asset.creator.name}</span>
          </div>
          <span className="license-pill">{asset.license.id}</span>
          <p>{creditLine(asset, locale)}</p>
          {getLicensePolicy(asset.license.id)?.noticeRequired && <p>{t(locale, "noticeGuidance")}</p>}
          {asset.attribution.modificationNotes && <p>{t(locale, "changes")}: {asset.attribution.modificationNotes}</p>}
          {(asset.licenseNotices ?? []).map(notice => <details key={notice.id}><summary>{notice.id}</summary><pre style={{whiteSpace:"pre-wrap", overflowWrap:"anywhere"}}>{notice.text}</pre></details>)}
          {asset.source.sourceUrl && asset.verified ? (
            <a href={asset.source.sourceUrl} target="_blank" rel="noopener noreferrer">
              {t(locale, "originalSource")} <Link2 />
            </a>
          ) : <p>{asset.source.sourceUrl ?? t(locale, "sourceNotSupplied")} ({t(locale, "selfDeclared")})</p>}
        </article>
      ))}
      {assets.length > 0 && (
        <div className="attribution-actions">
          <button
            type="button"
            className="button"
            onClick={() => onDownload("markdown")}
          >
            <FileDown />{uiText("ATTRIBUTIONS.md")}</button>
          <button
            type="button"
            className="button"
            onClick={() => onDownload("text")}
          >
            <FileDown />{uiText("Attribution.txt")}</button>
        </div>
      )}
    </div>
  );
}
