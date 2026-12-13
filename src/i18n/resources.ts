import { enResources } from "@/i18n/locales/en";
import { viResources } from "@/i18n/locales/vi";

export const resources = {
  en: enResources,
  vi: viResources,
} as const;

export type AppResources = typeof enResources;
export type AppNamespace = keyof AppResources;
