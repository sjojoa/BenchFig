import metadata from "../../product.json" with { type: "json" };

// Display metadata only. Storage namespaces, artwork identities, MIME types and
// portable document extensions are separate compatibility contracts.
export const product = Object.freeze(metadata);
