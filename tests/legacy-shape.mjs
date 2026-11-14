// The exact top-level shape a project file of an older format had, from a current project: the format
// 5 and 6 fields (components, styles, guides, display unit, export settings, guide lock) are removed,
// and formats 1 and 2 also lose the data arrays (format 1 also images) they never had. Objects and
// assets are kept as given, so a test still decides which object kinds and asset fields it carries.
export function legacyShape(project, version) {
  const { components, styles, guides, ...rest } = structuredClone(project);
  void components; void styles; void guides;
  const { displayUnit, export: exported, ...document } = rest.document;
  void displayUnit; void exported;
  const shaped = { ...rest, formatVersion: version, document, settings: { grid: rest.settings.grid, locale: rest.settings.locale } };
  if (version === '1.0.0' || version === '2.0.0') { delete shaped.dataSources; delete shaped.datasets; }
  if (version === '1.0.0') delete shaped.media;
  return shaped;
}
