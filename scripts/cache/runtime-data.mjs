import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

// Source-hosted Vercel builds install app dependencies, not the root audit tools.
const {z} = createRequire(new URL('../../app/package.json',import.meta.url))('zod');

export const PREVIEW_QUALITY = 0.80;
export const PREVIEW_DIMENSIONS = Object.freeze([192,384]);
export const PREVIEW_PRESET = `canvas WebP quality=${PREVIEW_QUALITY.toFixed(2)}; contain ${PREVIEW_DIMENSIONS.join('/')}; v1`;

export const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const previewSchema = z.object({
  format: z.enum(['svg', 'webp']), digest,
  width: z.number().int().min(1).max(384), height: z.number().int().min(1).max(384),
  bytes: z.number().int().min(1).max(2_000_000),
}).strict();
export const previewIndexSchema = z.object({
  schemaVersion: z.literal(1), manifestSha256: digest,
  encoder: z.string().min(1).max(200),
  records: z.record(digest, z.object({card: previewSchema, detail: previewSchema}).strict()),
}).strict();

export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const serialize = value => JSON.stringify(value) + '\n';

export function projectCatalog(manifest, archived) {
  const gallery = manifest.map(({evidence, verified, ...record}) => record);
  // Active identities supersede archived identities, exactly as in reviewedCatalog.
  const approved = [...new Map([...archived, ...manifest].map(record => [record.id, record])).values()]
    .map(record => [record.id, hash(record.fingerprint + hash(JSON.stringify([
      JSON.stringify(record.source), JSON.stringify(record.creator),
      JSON.stringify(record.license), JSON.stringify(record.licenseNotices ?? []),
      record.attribution.text,
    ])))]);
  return {gallery, approved};
}

export function validatePreviewIndex(index, manifest, manifestBytes) {
  index = previewIndexSchema.parse(index);
  if (!index.encoder.endsWith('; ' + PREVIEW_PRESET)) throw new Error('Preview encoder settings changed; regenerate previews.');
  if (index.manifestSha256 !== hash(manifestBytes)) throw new Error('Preview index belongs to a different catalog.');
  const originals = new Set(manifest.map(record => record.integrity.slice(7).toLowerCase()));
  if (originals.size !== Object.keys(index.records).length) throw new Error('Preview coverage differs from catalog.');
  for (const original of originals) {
    const record = index.records[original];
    if (!record) throw new Error('Missing preview: ' + original);
    for (const preview of [record.card, record.detail]) {
      if (preview.format === 'svg' && preview.digest !== original) throw new Error('Preview references a different original.');
    }
  }
  return index;
}
