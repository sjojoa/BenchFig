import {
  Activity, ArrowRightLeft, Atom, Axis3D, BarChart3, Beaker, Binary, Brain,
  Cable, CircleDot, CircleDotDashed, CircuitBoard, CloudSun, Cog, Cpu, Database,
  Dices, Dna, Droplets, Factory, Fish, Flashlight, FlaskConical, Gauge, Gem,
  Globe, Grid3X3, Heart, Hexagon, Layers, Library, ListFilter, Map, Microscope,
  Monitor, Network, Orbit, Rabbit, RefreshCw, Rocket, ScanEye, ScanLine, Shapes,
  ShieldPlus, Sigma, SlidersHorizontal, Sparkles, Sprout, Stethoscope, Syringe,
  Telescope, TestTubes, Trees, TriangleAlert, Waves, Wheat, Wifi, Workflow,
  Wrench, Zap, type LucideIcon,
} from "lucide-react";

function Bacterium() {
  return <svg className="science-navigation-icon" data-science-icon="bacterium"
    aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <g transform="rotate(-30 10 11)">
      <rect x="3" y="7" width="14" height="8" rx="4" />
      <path d="M6 7V5m5 2V5M6 15v2m5-2v2M17 11c2-3 4 3 6 0" />
      <path d="M6.5 11c1.5-2 3 2 4.5 0s2 2 3 0" />
    </g>
  </svg>;
}

function GeologicalHammer() {
  return <svg className="science-navigation-icon" data-science-icon="geological-hammer"
    aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10 10v10a1 1 0 0 0 1 1h1a1 1 0 0 0 1-1V8" />
    <path d="M3 4h7v1h3c4 0 6.5 2 8 5-3-1.5-5.5-2-8-2h-3v2H3Z" />
  </svg>;
}

const scienceIcons: Record<string, LucideIcon> = {
  biology: Dna, medicine: Stethoscope, chemistry: FlaskConical, physics: Atom,
  ecology: Trees, astronomy: Orbit, mathematics: Sigma, computing: Monitor,
  engineering: CircuitBoard, shared: Wrench,
};

const subcategoryIcons: Record<string, Record<string, LucideIcon>> = {
  biology: {
    cells: CircleDot, genetics: Dna, proteins: Network,
    plants: Sprout, organisms: Rabbit, processes: RefreshCw,
    laboratory: TestTubes, imaging: Microscope,
  },
  medicine: {
    anatomy: Heart, tissues: Layers, immunology: ShieldPlus, neuroscience: Brain,
    pathology: Activity, procedures: Syringe,
  },
  chemistry: {
    glassware: Beaker, apparatus: TestTubes, molecules: Atom,
    reactions: ArrowRightLeft, analysis: ListFilter, materials: Hexagon,
  },
  physics: {
    lenses: ScanLine, sources: Flashlight, detectors: ScanEye, fibers: Cable,
    mechanics: Cog, waves: Waves, apparatus: Gauge,
  },
  earth: {
    rocks: Gem, strata: Layers, patterns: Grid3X3, hydrology: Droplets,
    weather: CloudSun, maps: Map,
  },
  ecology: {
    ecosystems: Trees, terrestrial: Rabbit, aquatic: Fish, agriculture: Wheat,
    cycles: RefreshCw, climate: Globe, pollution: Factory,
  },
  astronomy: {
    "solar-system": Orbit, stars: Sparkles, instruments: Telescope,
    spacecraft: Rocket, orbits: Orbit,
  },
  mathematics: {
    geometry: Shapes, logic: CircleDotDashed, networks: Network,
    coordinates: Axis3D, probability: Dices, statistics: BarChart3,
  },
  computing: {
    "neural-networks": Network, algorithms: Workflow, hardware: Cpu,
    data: Database, networks: Wifi,
  },
  engineering: {
    passive: CircuitBoard, semiconductors: Cpu, measurement: Gauge,
    logic: Binary, control: SlidersHorizontal, energy: Zap, mechanical: Cog,
  },
  shared: { laboratory: TestTubes, general: Shapes, safety: TriangleAlert },
};

/** Navigation symbols stay recognizable even when filters leave a category empty. */
export function ScienceNavigationIcon({ scienceId, subcategoryId = "" }: { scienceId: string; subcategoryId?: string }) {
  if (scienceId === "earth" && !subcategoryId) return <GeologicalHammer />;
  if (scienceId === "biology" && subcategoryId === "microbiology") return <Bacterium />;
  const Icon = subcategoryIcons[scienceId]?.[subcategoryId] ?? scienceIcons[scienceId] ?? Library;
  return <Icon className="science-navigation-icon" data-science-icon={scienceId + (subcategoryId ? "/" + subcategoryId : "")}
    aria-hidden="true" focusable="false" strokeWidth={1.75} />;
}
