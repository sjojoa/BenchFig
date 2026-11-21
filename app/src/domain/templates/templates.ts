import { createProject } from "../project/factory";
import { legacyArrowToLine } from "../geometry/lineGeometry";
import type { ComponentDefinition, OpenBioFigureProject, ProjectObject } from "../project/schema";

import { FIGURE_TEMPLATES, type FigureTemplateId } from "./catalog";
export { FIGURE_TEMPLATES, type FigureTemplateId, type FigureTemplate } from "./catalog";

const newId = () => globalThis.crypto.randomUUID();

const common = (
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
) => ({
  id: newId(),
  name,
  x,
  y,
  width,
  height,
  scaleX: 1,
  scaleY: 1,
  angle: 0,
  opacity: 1,
  visible: true,
  locked: false,
  fill: "#ffffff",
  stroke: "#35545a",
  strokeWidth: 2,
});

function rect(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fill = "#ffffff",
): ProjectObject {
  return { ...common(name, x, y, width, height), kind: "rect", fill };
}

function ellipse(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fill = "#dff4f5",
): ProjectObject {
  return { ...common(name, x, y, width, height), kind: "ellipse", fill };
}

function text(
  name: string,
  value: string,
  x: number,
  y: number,
  fontSize = 26,
  width = Math.max(80, value.length * fontSize * 0.62),
): ProjectObject {
  return {
    ...common(name, x, y, width, fontSize * 1.3),
    kind: "text",
    text: value,
    fill: "#263238",
    stroke: null,
    strokeWidth: 0,
    fontFamily: "IBM Plex Sans",
    fontSize,
    fontWeight: name === "Figure title" ? 600 : 500,
    textAlign: "center",
  };
}

// A line with an arrow end, drawn exactly as the fixed template arrow of format 4.
function arrow(
  name: string,
  x: number,
  y: number,
  width: number,
): ProjectObject {
  return legacyArrowToLine({ ...common(name, x, y, width, 15), fill: "#35545a", stroke: "#35545a", strokeWidth: 3 });
}

function line(
  name: string,
  x: number,
  y: number,
  width: number,
  stroke = "#ffffff",
): ProjectObject {
  return {
    ...common(name, x, y, width, 4),
    kind: "line",
    fill: null,
    stroke,
    strokeWidth: 4,
    points: [0, 2, width, 2],
  };
}

function workflowObjects(): ProjectObject[] {
  const steps = ["Sample", "Prepare", "Measure", "Analyze"];
  const objects: ProjectObject[] = [
    text("Figure title", "Experimental workflow", 800, 105, 42),
  ];
  steps.forEach((label, index) => {
    const x = 245 + index * 370;
    objects.push(ellipse(`${label} step`, x, 420, 220, 150));
    objects.push(text(`${label} label`, label, x, 420, 25));
    objects.push(
      text(`${label} caption`, "Add method detail", x, 555, 18, 210),
    );
    if (index < steps.length - 1)
      objects.push(arrow(`Step ${index + 1} connector`, x + 190, 420, 130));
  });
  return objects;
}

function comparisonObjects(): ProjectObject[] {
  return [
    text("Figure title", "Condition comparison", 600, 70, 38),
    rect("Panel A", 320, 390, 500, 520, "#f7fafb"),
    rect("Panel B", 880, 390, 500, 520, "#f7fafb"),
    text("Panel A label", "A", 95, 155, 32),
    text("Panel B label", "B", 655, 155, 32),
    text("Condition A", "Control", 320, 180, 25),
    text("Condition B", "Treatment", 880, 180, 25),
    ellipse("Control placeholder", 320, 390, 190, 190),
    ellipse("Treatment placeholder", 880, 390, 190, 190, "#fae8c8"),
    text("Panel A caption", "Add observation", 320, 620, 18),
    text("Panel B caption", "Add observation", 880, 620, 18),
  ];
}

function microscopyObjects(): ProjectObject[] {
  const objects: ProjectObject[] = [
    text("Figure title", "Microscopy figure", 600, 58, 36),
  ];
  const panels = [
    ["A", 325, 300],
    ["B", 875, 300],
    ["C", 325, 740],
    ["D", 875, 740],
  ] as const;
  panels.forEach(([label, x, y]) => {
    objects.push(rect(`Panel ${label}`, x, y, 500, 380, "#263238"));
    // The badge behind each letter is one component: restyle it once for every panel.
    objects.push(instance(`Panel ${label} badge`, "annotation-badge", x - 215, y - 155, BADGE));
    objects.push(text(`Panel ${label} label`, label, x - 215, y - 155, 28));
    objects.push(text(`Panel ${label} placeholder`, "Image", x, y, 23));
    objects.push(line(`Panel ${label} scale bar`, x + 155, y + 145, 110));
  });
  return objects;
}

function pathwayObjects(): ProjectObject[] {
  return [
    text("Figure title", "Signaling mechanism", 800, 85, 40),
    text("Signal label", "Signal", 210, 320, 23),
    ellipse("Signal", 210, 410, 120, 120, "#fae8c8"),
    arrow("Signal to receptor", 290, 410, 180),
    // The receptor (box and label) is a component, so further receptors stay identical when edited.
    instance("Receptor", "receptor", 540, 410, RECEPTOR),
    arrow("Receptor to kinase", 650, 410, 150),
    ellipse("Kinase", 870, 410, 150, 110, "#e8e6f8"),
    text("Kinase label", "Kinase", 870, 410, 22),
    arrow("Kinase to response", 965, 410, 150),
    rect("Response", 1240, 410, 260, 150, "#e1f1e7"),
    text("Response label", "Cell response", 1240, 410, 23),
    text(
      "Mechanism note",
      "Add regulators, evidence, and conditions",
      800,
      675,
      19,
    ),
  ];
}

function timelineObjects(): ProjectObject[] {
  const objects: ProjectObject[] = [
    text("Figure title", "Treatment timeline", 800, 90, 40),
    line("Study timeline", 800, 450, 1220, "#35545a"),
  ];
  const events = [
    ["Baseline", "Day 0"],
    ["Dose", "Day 3"],
    ["Sample", "Day 7"],
    ["Endpoint", "Day 14"],
  ] as const;
  events.forEach(([label, time], index) => {
    const x = 260 + index * 360;
    objects.push(ellipse(`${label} marker`, x, 450, 44, 44, "#0f766e"));
    objects.push(text(`${label} label`, label, x, 350, 23));
    objects.push(text(`${label} time`, time, x, 520, 18));
    objects.push(text(`${label} note`, "Add detail", x, 590, 17));
  });
  return objects;
}

function graphicalAbstractObjects(): ProjectObject[] {
  const stages = [
    ["Question", "State the biological question", "#f7fafb"],
    ["Method", "Show the experimental approach", "#dff4f5"],
    ["Finding", "Summarize the main result", "#e1f1e7"],
  ] as const;
  const objects: ProjectObject[] = [
    text("Figure title", "Graphical abstract", 900, 85, 42),
  ];
  stages.forEach(([label, caption, fill], index) => {
    const x = 335 + index * 565;
    objects.push(rect(`${label} stage`, x, 500, 450, 620, fill));
    objects.push(text(`${label} heading`, label, x, 255, 29));
    objects.push(ellipse(`${label} visual`, x, 470, 210, 180));
    objects.push(text(`${label} caption`, caption, x, 690, 20, 360));
    if (index < stages.length - 1)
      objects.push(arrow(`${label} connector`, x + 250, 500, 100));
  });
  return objects;
}

// A protocol: numbered steps left to right, each with a caption, joined by arrows; `extra` adds a drawing.
function protocolObjects(title: string, steps: readonly (readonly [string, string])[], extra: () => ProjectObject[] = () => []): () => ProjectObject[] {
  return () => {
    const objects: ProjectObject[] = [text("Figure title", title, 900, 95, 40)];
    const pitch = 1500 / steps.length, start = 150 + pitch / 2;
    steps.forEach(([label, caption], index) => {
      const x = start + index * pitch;
      objects.push({ ...rect(`${label} step`, x, 400, pitch - 70, 170, "#f7fafb"), cornerRadius: 14 } as ProjectObject);
      objects.push(ellipse(`${label} number badge`, x - (pitch - 70) / 2 + 28, 330, 40, 40, "#0f766e"));
      objects.push({ ...text(`${label} number`, String(index + 1), x - (pitch - 70) / 2 + 28, 330, 19, 40), fill: "#ffffff" } as ProjectObject);
      objects.push(text(`${label} label`, label, x, 395, 23, pitch - 90));
      objects.push(text(`${label} caption`, caption, x, 590, 17, pitch - 80));
      if (index < steps.length - 1) objects.push(arrow(`Step ${index + 1} connector`, x + pitch / 2, 400, 50));
    });
    return [...objects, ...extra()];
  };
}

function wellPlate(x: number, y: number): ProjectObject {
  const well = ellipse("Well", -99, -63, 14, 14, "#ffffff");
  return { ...common("96-well plate", x, y, 236, 158), kind: "group", fill: null, stroke: null, strokeWidth: 0, children: [
    rect("Plate", 0, 0, 236, 158, "#f4f7f8"),
    { ...common("Wells", 0, 0, 212, 140), kind: "repeat", fill: null, stroke: null, strokeWidth: 0, source: well, arrangement: { kind: "grid", rows: 8, columns: 12, spacingX: 18, spacingY: 18 } },
  ] } as ProjectObject;
}

function gel(x: number, y: number): ProjectObject {
  const lanes = [0, 1, 2, 3, 4, 5].map(lane => ({ ...rect(`Lane ${lane + 1} band`, -125 + lane * 50, -10 + (lane % 3) * 18, 34, 9, "#263238"), stroke: null, strokeWidth: 0 } as ProjectObject));
  return { ...common("Gel", x, y, 320, 200), kind: "group", fill: null, stroke: null, strokeWidth: 0, children: [
    rect("Gel body", 0, 0, 320, 200, "#e8eef0"),
    ...[0, 1, 2, 3, 4, 5].map(lane => ({ ...rect(`Well ${lane + 1}`, -125 + lane * 50, -85, 34, 10, "#b0bec5"), stroke: null, strokeWidth: 0 } as ProjectObject)),
    ...lanes,
  ] } as ProjectObject;
}

function studyTimelineObjects(): ProjectObject[] {
  const objects: ProjectObject[] = [text("Figure title", "In vivo study timeline", 900, 90, 40), line("Study timeline", 900, 450, 1460, "#35545a")];
  const events = [["Acclimation", "Day −7"], ["Randomize", "Day 0"], ["Dosing", "Days 1–14"], ["Sampling", "Day 7"], ["Endpoint", "Day 28"]] as const;
  events.forEach(([label, time], index) => {
    const x = 240 + index * 330;
    objects.push(ellipse(`${label} marker`, x, 450, 44, 44, index === 2 ? "#d55e00" : "#0f766e"));
    objects.push(text(`${label} label`, label, x, 350, 23));
    objects.push(text(`${label} time`, time, x, 520, 18));
    objects.push(text(`${label} note`, "Add detail", x, 590, 17));
  });
  objects.push({ ...rect("Dosing window", 900, 450, 300, 18, "#fae8c8"), stroke: null, strokeWidth: 0, opacity: 0.8 } as ProjectObject);
  objects.push(text("Group note", "Groups: vehicle · low dose · high dose (n = 10 each)", 900, 690, 20, 700));
  return objects;
}

// Reusable template parts. Each template that uses one receives its own definition (fresh IDs), at the
// size and with the label the template drew before.
const RECEPTOR = { width: 190, height: 120 }, BADGE = { width: 44, height: 44 };

function instance(name: string, componentId: string, x: number, y: number, size: { width: number; height: number }): ProjectObject {
  return { ...common(name, x, y, size.width, size.height), kind: "component", fill: null, stroke: null, strokeWidth: 0, componentId, tint: null };
}

function part(name: string, size: { width: number; height: number }, children: ProjectObject[]): ProjectObject {
  return { ...common(name, 0, 0, size.width, size.height), kind: "group", fill: null, stroke: null, strokeWidth: 0, children };
}

const templateComponents: Partial<Record<FigureTemplateId, () => ComponentDefinition[]>> = {
  "pathway-mechanism": () => [{ id: "receptor", name: "Receptor", naturalSize: RECEPTOR, object: part("Receptor",
    RECEPTOR, [rect("Receptor body", 0, 0, RECEPTOR.width, RECEPTOR.height, "#dff4f5"), text("Receptor label", "Receptor", 0, 0, 23)]) }],
  "microscopy-grid": () => [{ id: "annotation-badge", name: "Annotation badge", naturalSize: BADGE, object: part("Annotation badge",
    BADGE, [{ ...rect("Badge", 0, 0, BADGE.width, BADGE.height, "#ffffff"), cornerRadius: 8 } as ProjectObject]) }],
};

const templateObjects: Record<FigureTemplateId, () => ProjectObject[]> = {
  "experimental-workflow": workflowObjects,
  "comparison-panels": comparisonObjects,
  "microscopy-grid": microscopyObjects,
  "pathway-mechanism": pathwayObjects,
  "treatment-timeline": timelineObjects,
  "graphical-abstract": graphicalAbstractObjects,
  "elisa-protocol": protocolObjects("ELISA protocol", [["Coat", "Capture antibody, overnight at 4 °C"], ["Block", "1% BSA, 1 h"], ["Samples", "Standards and samples, 2 h"],
    ["Detect", "Detection antibody and HRP, 1 h"], ["Read", "TMB substrate, read at 450 nm"]], () => [wellPlate(900, 780)]),
  "western-blot": protocolObjects("Western blot", [["Lyse", "RIPA buffer with protease inhibitors"], ["Separate", "SDS-PAGE"], ["Transfer", "To PVDF membrane"],
    ["Probe", "Primary and secondary antibodies"], ["Image", "Chemiluminescence"]], () => [gel(900, 760)]),
  "qpcr-protocol": protocolObjects("qPCR workflow", [["Extract", "Total RNA"], ["Reverse transcribe", "cDNA synthesis"], ["Amplify", "SYBR or probe, 40 cycles"],
    ["Analyze", "ΔΔCt against a reference gene"]]),
  "crispr-knockout": protocolObjects("CRISPR knockout", [["Design", "Guide RNA against the target exon"], ["Deliver", "Cas9 RNP by electroporation"], ["Edit", "Double-strand break, indels"],
    ["Select", "Single-cell clones"], ["Validate", "Sequencing and western blot"]]),
  "in-vivo-timeline": studyTimelineObjects,
};

export function createTemplateProject(
  templateId: FigureTemplateId,
): OpenBioFigureProject {
  const template = FIGURE_TEMPLATES.find((item) => item.id === templateId);
  if (!template) throw new Error(`Unknown figure template: ${templateId}`);
  const project = createProject("custom", {
    width: template.width,
    height: template.height,
  });
  project.metadata.title = template.title;
  project.document.preset = `template:${template.id}`;
  project.objects = templateObjects[templateId]();
  project.components = templateComponents[templateId]?.() ?? [];
  return project;
}
