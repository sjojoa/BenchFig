// Shared by the interactive home and its build-time HTML. No editor dependencies.
export type FigureTemplateId =
  | "experimental-workflow"
  | "comparison-panels"
  | "microscopy-grid"
  | "pathway-mechanism"
  | "treatment-timeline"
  | "graphical-abstract";

export interface FigureTemplate {
  id: FigureTemplateId;
  title: string;
  description: string;
  width: number;
  height: number;
  preview:
    | "workflow"
    | "comparison"
    | "microscopy"
    | "pathway"
    | "timeline"
    | "abstract";
}

export const FIGURE_TEMPLATES: FigureTemplate[] = [
  {
    id: "experimental-workflow",
    title: "Experimental workflow",
    description: "Four editable steps with directional flow",
    width: 1600,
    height: 900,
    preview: "workflow",
  },
  {
    id: "comparison-panels",
    title: "Comparison A/B",
    description: "Two labeled panels for conditions or groups",
    width: 1200,
    height: 800,
    preview: "comparison",
  },
  {
    id: "microscopy-grid",
    title: "Microscopy grid",
    description: "Four labeled image panels with scale bars",
    width: 1200,
    height: 1000,
    preview: "microscopy",
  },
  {
    id: "pathway-mechanism",
    title: "Pathway mechanism",
    description: "Signal, receptor, pathway, and cellular response",
    width: 1600,
    height: 900,
    preview: "pathway",
  },
  {
    id: "treatment-timeline",
    title: "Treatment timeline",
    description: "Editable study events across a clear time axis",
    width: 1600,
    height: 900,
    preview: "timeline",
  },
  {
    id: "graphical-abstract",
    title: "Graphical abstract",
    description: "Question, method, and finding in three concise stages",
    width: 1800,
    height: 1000,
    preview: "abstract",
  },
];

