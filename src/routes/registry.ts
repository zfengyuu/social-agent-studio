export type RouteGroup =
  | "workspace"
  | "profiles"
  | "operations"
  | "social"
  | "intelligence"
  | "growth"
  | "system";

export type RouteDefinition = {
  path: string;
  labelKey: `routes.${string}`;
  groupKey: RouteGroup;
  featureIds: readonly string[];
  /** True when a screen is navigable; functional feature status lives in docs/ROADMAP.md. */
  implemented: boolean;
  /** The screen is a UI-only preview and does not imply backend feature completion. */
  previewOnly?: boolean;
  navigation: boolean;
};

export const routeRegistry: readonly RouteDefinition[] = [
  {
    path: "/",
    labelKey: "routes.dashboard",
    groupKey: "workspace",
    featureIds: ["F04-14"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/profiles",
    labelKey: "routes.profiles",
    groupKey: "profiles",
    featureIds: ["F01-01"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/profiles/:id",
    labelKey: "routes.profileDetails",
    groupKey: "profiles",
    featureIds: ["F01-07"],
    implemented: true,
    navigation: false,
  },
  {
    path: "/automation",
    labelKey: "routes.automation",
    groupKey: "operations",
    featureIds: ["F02-03", "F02-06", "F02-08"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/automation/recorder/:id",
    labelKey: "routes.recorder",
    groupKey: "operations",
    featureIds: ["F02-08"],
    implemented: true,
    navigation: false,
  },
  {
    path: "/jobs",
    labelKey: "routes.jobs",
    groupKey: "operations",
    featureIds: ["F02-04"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/activity",
    labelKey: "routes.activity",
    groupKey: "operations",
    featureIds: ["F02-07"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/inbox",
    labelKey: "routes.inbox",
    groupKey: "social",
    featureIds: ["F04-10", "F04-11"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/approvals",
    labelKey: "routes.approvals",
    groupKey: "social",
    featureIds: ["F02-05", "F04-06"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/content",
    labelKey: "routes.content",
    groupKey: "social",
    featureIds: ["F04-04", "F05-01"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/posts",
    labelKey: "routes.posts",
    groupKey: "social",
    featureIds: ["F04-09"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/targets",
    labelKey: "routes.targets",
    groupKey: "social",
    featureIds: ["F04-01", "F04-02"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/analysis",
    labelKey: "routes.analysis",
    groupKey: "social",
    featureIds: ["F04-03"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/agent",
    labelKey: "routes.agent",
    groupKey: "intelligence",
    featureIds: ["F03-06"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/office",
    labelKey: "routes.office",
    groupKey: "intelligence",
    featureIds: ["F06-02"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/brain",
    labelKey: "routes.brain",
    groupKey: "intelligence",
    featureIds: ["F03-02", "F06-01"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/products",
    labelKey: "routes.products",
    groupKey: "intelligence",
    featureIds: ["F03-03"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/skills",
    labelKey: "routes.skills",
    groupKey: "intelligence",
    featureIds: ["F03-08"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/ads",
    labelKey: "routes.ads",
    groupKey: "growth",
    featureIds: ["F05-09"],
    implemented: true,
    previewOnly: true,
    navigation: true,
  },
  {
    path: "/network",
    labelKey: "routes.network",
    groupKey: "system",
    featureIds: ["F01-08"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/extensions",
    labelKey: "routes.extensions",
    groupKey: "system",
    featureIds: ["F01-09"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/integrations",
    labelKey: "routes.integrations",
    groupKey: "system",
    featureIds: ["F03-01", "F05-06"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/settings",
    labelKey: "routes.settings",
    groupKey: "system",
    featureIds: ["F00-05", "F06-03"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/diagnostics",
    labelKey: "routes.diagnostics",
    groupKey: "system",
    featureIds: ["F00-07"],
    implemented: true,
    navigation: true,
  },
  {
    path: "/design-system",
    labelKey: "routes.designSystem",
    groupKey: "system",
    featureIds: ["F00-02"],
    implemented: true,
    navigation: true,
  },
] as const;

export function normalizeRoutePath(path: string): string {
  const withoutSuffix = path.split(/[?#]/, 1)[0] || "/";
  const withLeadingSlash = withoutSuffix.startsWith("/")
    ? withoutSuffix
    : `/${withoutSuffix}`;
  const normalized = withLeadingSlash.replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  return normalized || "/";
}

export function routePathFromLocation(location: {
  pathname: string;
  hash: string;
}): string {
  const hashRoute = location.hash.startsWith("#/")
    ? location.hash.slice(1)
    : location.pathname;
  return normalizeRoutePath(hashRoute);
}

export function routeHref(path: string): string {
  return `#${normalizeRoutePath(path)}`;
}

function matchesPath(template: string, pathname: string): boolean {
  const templateSegments = normalizeRoutePath(template).split("/").filter(Boolean);
  const pathSegments = pathname.split("/").filter(Boolean);
  if (templateSegments.length !== pathSegments.length) return false;

  return templateSegments.every((segment, index) => {
    const value = pathSegments[index];
    return segment.startsWith(":") ? value.length > 0 : segment === value;
  });
}

export function resolveRoute(path: string): RouteDefinition | undefined {
  const pathname = normalizeRoutePath(path);
  return routeRegistry.find((route) => matchesPath(route.path, pathname));
}
