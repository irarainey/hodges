import config from "../../../../app.config.json" with { type: "json" };

export const appName = config.name;
export const githubClientId = config.githubClientId;
export const githubAppSlug = config.githubAppSlug;
export const displayName = appName.charAt(0).toUpperCase() + appName.slice(1);
