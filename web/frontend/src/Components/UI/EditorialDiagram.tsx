export type EditorialDiagramKind =
  | "runtime"
  | "commands"
  | "dashboard"
  | "services"
  | "providers"
  | "atlas";

interface DiagramNodeData {
  tag: string;
  title: string;
  detail: string;
}

interface FanDiagramData {
  title: string;
  description: string;
  center: DiagramNodeData;
  left: DiagramNodeData[];
  right: DiagramNodeData[];
}

const fanDiagrams: Record<"runtime" | "providers" | "atlas", FanDiagramData> = {
  runtime: {
    title: "Lemegeton runtime architecture",
    description: "Discord gateway events, scheduled workers and approved dashboard operations enter one TypeScript runtime. Provider adapters, shared libSQL and the private RocksDB object store remain separate destinations.",
    center: { tag: "RUNTIME", title: "Lemegeton runtime", detail: "TypeScript · discord.js" },
    left: [
      { tag: "INPUT", title: "Discord gateway", detail: "Commands, buttons and events" },
      { tag: "WORKERS", title: "Background workers", detail: "Scheduled runtime tasks" },
      { tag: "BRIDGE", title: "Dashboard bridge", detail: "Approved bot-side operations" },
    ],
    right: [
      { tag: "PROVIDERS", title: "Provider adapters", detail: "External media metadata" },
      { tag: "DATABASE", title: "Shared libSQL", detail: "Structured records and state" },
      { tag: "OBJECTS", title: "RocksDB object store", detail: "Private binary objects" },
    ],
  },
  providers: {
    title: "Provider integration boundaries",
    description: "Distinct media categories enter provider-specific helpers. The helpers return source-aware metadata while keeping unavailable fields and unverified relationships explicit.",
    center: { tag: "ADAPTERS", title: "Provider-specific helpers", detail: "Requests · parsing · provenance" },
    left: [
      { tag: "ANIME", title: "AniList", detail: "Anime, manga and relations" },
      { tag: "VIDEO", title: "TMDB · IGDB · Steam", detail: "Film, television and games" },
      { tag: "BOOKS", title: "Books · webnovels", detail: "Edition and platform metadata" },
    ],
    right: [
      { tag: "RESULTS", title: "Source-aware records", detail: "Provider IDs and attribution" },
      { tag: "EVIDENCE", title: "Verified relationships", detail: "Declared links, not guesses" },
      { tag: "COMMUNITY", title: "Reviewed corrections", detail: "Guild-scoped submissions" },
    ],
  },
  atlas: {
    title: "Knowledge Atlas relationships",
    description: "The Knowledge Atlas connects media records, creators and source evidence to franchise, adaptation and community-reviewed relationships. Each relationship retains its provenance.",
    center: { tag: "DISCOVER", title: "Knowledge Atlas", detail: "Evidence-backed relationships" },
    left: [
      { tag: "RECORDS", title: "Media records", detail: "Stable source identifiers" },
      { tag: "PEOPLE", title: "Creators", detail: "Authors, artists and credits" },
      { tag: "SOURCES", title: "Source evidence", detail: "Provenance and citations" },
    ],
    right: [
      { tag: "SERIES", title: "Franchises", detail: "Source-declared membership" },
      { tag: "MEDIA", title: "Adaptations", detail: "Evidence-backed relations" },
      { tag: "REVIEW", title: "Community review", detail: "Corrections with guild scope" },
    ],
  },
};

const branchDiagrams: Record<"commands" | "services", {
  title: string;
  description: string;
  root: DiagramNodeData;
  nodes: DiagramNodeData[];
}> = {
  commands: {
    title: "Lemegeton command architecture",
    description: "The command registry dispatches to four focused feature environments: discovery and archives, community activities, member tools, and music and server settings.",
    root: { tag: "ENTRY", title: "src/registry.ts", detail: "Command registration and dispatch" },
    nodes: [
      { tag: "MEDIA", title: "Discovery & archives", detail: "/discover · /archive" },
      { tag: "COMMUNITY", title: "Community features", detail: "/community · /play" },
      { tag: "MEMBERS", title: "Profiles & roles", detail: "/profile · /custom-role" },
      { tag: "SERVER", title: "Music & settings", detail: "/music · /settings" },
    ],
  },
  services: {
    title: "Lemegeton shared runtime services",
    description: "One bot runtime coordinates provider helpers, command services, structured libSQL storage and the private RocksDB object store. Each request uses only the required path.",
    root: { tag: "RUNTIME", title: "Lemegeton runtime", detail: "One client · multiple guilds" },
    nodes: [
      { tag: "INTEGRATION", title: "Provider helpers", detail: "Source-specific requests" },
      { tag: "DOMAIN", title: "Command services", detail: "Reusable domain operations" },
      { tag: "DATABASE", title: "Shared libSQL", detail: "Structured records and state" },
      { tag: "OBJECTS", title: "RocksDB", detail: "Private binary objects" },
    ],
  },
};

const dashboardData = {
  title: "Dashboard request and authority flow",
  description: "Browser requests pass through the Rust and Axum security boundary. Approved API operations, private bot-bridge calls and shared database access remain distinct destinations.",
  browser: { tag: "CLIENT", title: "Browser", detail: "Authorised manager session" },
  gate: { tag: "SECURITY", title: "Rust / Axum", detail: "OAuth · session · CSRF · access" },
  destinations: [
    { tag: "API", title: "Dashboard API", detail: "Scoped reads and approved writes" },
    { tag: "BOT", title: "Private bot bridge", detail: "Operations requiring the live bot" },
    { tag: "DATA", title: "Shared libSQL", detail: "Authoritative structured storage" },
  ],
};

function Node({
  data,
  x,
  y,
  width = 260,
  height = 72,
  emphasis = false,
  centered = false,
}: {
  data: DiagramNodeData;
  x: number;
  y: number;
  width?: number;
  height?: number;
  emphasis?: boolean;
  centered?: boolean;
}) {
  const tagWidth = Math.ceil(Math.max(44, data.tag.length * 6.4 + 16) / 4) * 4;
  const titleY = centered ? y + 84 : y + 46;
  const detailY = centered ? y + 104 : y + 62;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx="6"
        fill={emphasis ? "#181818" : "#101010"}
        stroke={emphasis ? "#888888" : "#414141"}
        strokeWidth={emphasis ? "1.2" : "1"}
      />
      <rect
        x={x + 12}
        y={y + (centered ? 28 : 10)}
        width={tagWidth}
        height="18"
        rx="2"
        fill="none"
        stroke="#555555"
        strokeWidth=".8"
      />
      <text
        x={x + 12 + tagWidth / 2}
        y={y + (centered ? 41 : 23)}
        fill="#a2a2a2"
        fontFamily="var(--font-mono), Geist Mono, DejaVu Sans Mono, monospace"
        fontSize="9"
        fontWeight="500"
        letterSpacing=".6"
        textAnchor="middle"
      >
        {data.tag}
      </text>
      <text
        x={centered ? x + width / 2 : x + 12}
        y={titleY}
        fill="#eeeeee"
        fontFamily="var(--font-ui), Geist, DejaVu Sans, Arial, sans-serif"
        fontSize={centered ? "16" : "14"}
        fontWeight="600"
        textAnchor={centered ? "middle" : "start"}
      >
        {data.title}
      </text>
      <text
        x={centered ? x + width / 2 : x + 12}
        y={detailY}
        fill="#999999"
        fontFamily="var(--font-mono), Geist Mono, DejaVu Sans Mono, monospace"
        fontSize="10"
        fontWeight="400"
        textAnchor={centered ? "middle" : "start"}
      >
        {data.detail}
      </text>
      {centered ? (
        <line x1={x + 32} y1={y + 120} x2={x + width - 32} y2={y + 120} stroke="#363636" strokeWidth=".8" />
      ) : null}
      {centered ? (
        <text
          x={x + width / 2}
          y={y + 140}
          fill="#777777"
          fontFamily="var(--font-mono), Geist Mono, DejaVu Sans Mono, monospace"
          fontSize="9"
          letterSpacing=".7"
          textAnchor="middle"
        >
          MULTI-GUILD BOUNDARY
        </text>
      ) : null}
    </g>
  );
}

function elbowPath(startX: number, startY: number, laneX: number, endX: number, endY: number) {
  if (startY === endY) {
    return ["M", startX, startY, "H", endX].join(" ");
  }
  const radius = 8;
  const direction = endY > startY ? 1 : -1;
  return [
    "M", startX, startY,
    "H", laneX - radius,
    "Q", laneX, startY, laneX, startY + direction * radius,
    "V", endY - direction * radius,
    "Q", laneX, endY, laneX + radius, endY,
    "H", endX,
  ].join(" ");
}

function FanDiagram({ kind }: { kind: "runtime" | "providers" | "atlas" }) {
  const data = fanDiagrams[kind];
  const centers = [80, 240, 400];
  const ports = [192, 240, 288];
  const leftLanes = [320, 344, 368];
  const rightLanes = [644, 660, 676];

  return (
    <svg
      className="hiw-editorial-svg"
      viewBox="0 0 1000 480"
      role="img"
      aria-labelledby={"hiw-" + kind + "-title"}
      aria-describedby={"hiw-" + kind + "-desc"}
      focusable="false"
    >
      <title id={"hiw-" + kind + "-title"}>{data.title}</title>
      <desc id={"hiw-" + kind + "-desc"}>{data.description}</desc>
      <defs>
        <marker id={"hiw-" + kind + "-arrow"} markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
          <path d="M0 0L8 3L0 6Z" fill="#929292" />
        </marker>
      </defs>
      <g fill="none" stroke="#777777" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" markerEnd={"url(#hiw-" + kind + "-arrow)"}>
        {centers.map((startY, index) => (
          <path key={"left-" + index} d={elbowPath(292, startY, leftLanes[index], 384, ports[index])} />
        ))}
        {centers.map((endY, index) => (
          <path key={"right-" + index} d={elbowPath(616, ports[index], rightLanes[index], 708, endY)} />
        ))}
      </g>
      {data.left.map((node, index) => (
        <Node key={node.tag} data={node} x={32} y={44 + index * 160} />
      ))}
      <Node data={data.center} x={384} y={168} width={232} height={144} emphasis centered />
      {data.right.map((node, index) => (
        <Node key={node.tag} data={node} x={708} y={44 + index * 160} />
      ))}
    </svg>
  );
}

function BranchDiagram({ kind }: { kind: "commands" | "services" }) {
  const data = branchDiagrams[kind];
  const xs = [32, 272, 512, 752];
  const centers = [140, 380, 620, 860];
  const rootY = kind === "commands" ? 36 : 32;
  const rootHeight = kind === "commands" ? 68 : 72;
  const busY = kind === "commands" ? 164 : 168;
  const nodeY = kind === "commands" ? 208 : 240;
  const nodeHeight = kind === "commands" ? 136 : 104;
  const rootX = kind === "commands" ? 420 : 392;
  const rootWidth = kind === "commands" ? 160 : 216;

  return (
    <svg
      className="hiw-editorial-svg"
      viewBox="0 0 1000 480"
      role="img"
      aria-labelledby={"hiw-" + kind + "-title"}
      aria-describedby={"hiw-" + kind + "-desc"}
      focusable="false"
    >
      <title id={"hiw-" + kind + "-title"}>{data.title}</title>
      <desc id={"hiw-" + kind + "-desc"}>{data.description}</desc>
      <defs>
        <marker id={"hiw-" + kind + "-arrow"} markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
          <path d="M0 0L8 3L0 6Z" fill="#929292" />
        </marker>
      </defs>
      <g fill="none" stroke="#777777" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
        <path d={"M500 " + (rootY + rootHeight) + " V" + busY} />
        <path d={"M140 " + busY + " H860"} />
        {centers.map((x, index) => (
          <path key={index} d={"M" + x + " " + busY + " V" + (nodeY - 8)} markerEnd={"url(#hiw-" + kind + "-arrow)"} />
        ))}
      </g>
      <Node data={data.root} x={rootX} y={rootY} width={rootWidth} height={rootHeight} emphasis />
      {data.nodes.map((node, index) => (
        <Node key={node.tag} data={node} x={xs[index]} y={nodeY} width={216} height={nodeHeight} />
      ))}
    </svg>
  );
}

function DashboardDiagram() {
  return (
    <svg
      className="hiw-editorial-svg"
      viewBox="0 0 1000 480"
      role="img"
      aria-labelledby="hiw-dashboard-title"
      aria-describedby="hiw-dashboard-desc"
      focusable="false"
    >
      <title id="hiw-dashboard-title">{dashboardData.title}</title>
      <desc id="hiw-dashboard-desc">{dashboardData.description}</desc>
      <defs>
        <marker id="hiw-dashboard-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
          <path d="M0 0L8 3L0 6Z" fill="#929292" />
        </marker>
      </defs>
      <g fill="none" stroke="#777777" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" markerEnd="url(#hiw-dashboard-arrow)">
        <path d="M232 240 H392" />
        <path d={elbowPath(608, 208, 640, 720, 100)} />
        <path d={elbowPath(608, 240, 664, 720, 256)} />
        <path d={elbowPath(608, 272, 688, 720, 412)} />
      </g>
      <Node data={dashboardData.browser} x={32} y={188} width={200} height={104} />
      <Node data={dashboardData.gate} x={392} y={176} width={216} height={128} emphasis />
      {dashboardData.destinations.map((node, index) => (
        <Node key={node.tag} data={node} x={720} y={56 + index * 156} width={248} height={88} />
      ))}
    </svg>
  );
}

export function EditorialDiagram({ kind }: { kind: EditorialDiagramKind }) {
  const title = kind === "dashboard" ? dashboardData.title
    : kind === "commands" || kind === "services" ? branchDiagrams[kind].title
    : fanDiagrams[kind].title;
  return (
    <div className="hiw-editorial-scroll" role="region" aria-label={title} tabIndex={0}>
      {kind === "dashboard" ? <DashboardDiagram /> : null}
      {kind === "commands" || kind === "services" ? <BranchDiagram kind={kind} /> : null}
      {kind === "runtime" || kind === "providers" || kind === "atlas" ? <FanDiagram kind={kind} /> : null}
    </div>
  );
}
