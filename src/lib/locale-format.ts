import { localeForIntl, type UiLocale } from "@/i18n/locale";

type DateValue = string | number | Date;

function parsedDate(value: DateValue): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(
  value: DateValue,
  locale: UiLocale,
  options: Omit<Intl.DateTimeFormatOptions, "dateStyle" | "timeStyle"> = {},
): string {
  const date = parsedDate(value);
  if (!date) return "—";
  const hasDateComponents = [
    options.day,
    options.era,
    options.month,
    options.weekday,
    options.year,
  ].some((component) => component !== undefined);
  return new Intl.DateTimeFormat(localeForIntl(locale), {
    ...(hasDateComponents ? {} : { dateStyle: "medium" as const }),
    ...options,
  }).format(date);
}

export function formatDateTime(
  value: DateValue,
  locale: UiLocale,
  timeZone?: string,
): string {
  const date = parsedDate(value);
  if (!date) return "—";
  return new Intl.DateTimeFormat(localeForIntl(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

export function formatNumber(
  value: number,
  locale: UiLocale,
  options: Intl.NumberFormatOptions = {},
): string {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat(localeForIntl(locale), options).format(value);
}

export function formatCurrency(
  value: number,
  locale: UiLocale,
  currency: string,
  options: Omit<Intl.NumberFormatOptions, "style" | "currency"> = {},
): string {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat(localeForIntl(locale), {
    style: "currency",
    currency,
    ...options,
  }).format(value);
}

export type DurationUnit = "seconds" | "minutes" | "hours";

export function formatDuration(
  milliseconds: number,
  locale: UiLocale,
  translateUnit: (unit: DurationUnit, count: number) => string,
): string {
  if (!Number.isFinite(milliseconds)) return "—";
  const absoluteMs = Math.max(0, milliseconds);
  const unit: DurationUnit = absoluteMs < 60_000
    ? "seconds"
    : absoluteMs < 3_600_000
      ? "minutes"
      : "hours";
  const divisor = unit === "seconds" ? 1_000 : unit === "minutes" ? 60_000 : 3_600_000;
  const count = Math.round((absoluteMs / divisor) * 10) / 10;
  return `${formatNumber(count, locale, { maximumFractionDigits: 1 })} ${translateUnit(unit, count)}`;
}
