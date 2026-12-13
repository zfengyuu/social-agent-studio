export type DashboardProfileResponse = {
  status: "active" | "archived";
};

export type DashboardActivityResponse = {
  id: string;
  eventType: string;
  profileName: string;
  toState: string;
  occurredAt: string;
};

export type DashboardActivity = DashboardActivityResponse;

export type DashboardSnapshot = {
  activeProfileCount: number;
  recentActivity: DashboardActivity[];
};

export function projectDashboardSnapshot(
  profiles: DashboardProfileResponse[],
  events: DashboardActivityResponse[],
): DashboardSnapshot {
  return {
    activeProfileCount: profiles.filter((profile) => profile.status === "active").length,
    recentActivity: events.slice(0, 5).map(({ id, eventType, profileName, toState, occurredAt }) => ({
      id,
      eventType,
      profileName,
      toState,
      occurredAt,
    })),
  };
}
