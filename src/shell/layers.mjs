/**
 * Translation layers catalog shown in Library → Translation layers.
 * Stub for now (owner: "we can expand on this later") — names live here so they are searchable
 * from the Library; install/launch wiring is future work.
 */
export const TRANSLATION_LAYERS = [
  {
    id: "vodka",
    name: "Vodka",
    blurb: "Windows-build translation layer — runs console-class games (GTA VI test target) through Proton.",
    status: "known",
  },
  {
    id: "anyps5",
    name: "AnyPS5",
    blurb: "PlayStation 5 translation layer — catalogued; setup details to come.",
    status: "known",
  },
];

export function filterLayers(query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return TRANSLATION_LAYERS;
  return TRANSLATION_LAYERS.filter(layer => `${layer.name} ${layer.blurb}`.toLowerCase().includes(q));
}
