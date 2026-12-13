import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Camera, ImagePlus, Save, Send, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatNumber } from "@/lib/locale-format";
import { PreviewPage, PreviewPanel, SectionLabel } from "./PreviewChrome";

const channels = ["Facebook", "Instagram", "TikTok"] as const;
type Channel = (typeof channels)[number];

export default function ContentPreviewPage() {
  const { t, i18n } = useTranslation("social");
  const locale = uiLocaleFromLanguage(i18n.resolvedLanguage ?? i18n.language);
  const [channel, setChannel] = useState<Channel>("Facebook");
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const remaining = 2_200 - caption.length;

  return (
    <PreviewPage
      eyebrow={t("previews.content.eyebrow")}
      title={t("previews.content.title")}
      description={t("previews.content.description")}
      featureIds={["F04-04", "F05-01"]}
    >
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(19rem,0.78fr)]">
        <PreviewPanel className="overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4">
            <div>
              <SectionLabel>{t("previews.content.newContent")}</SectionLabel>
              <h2 className="mt-2 text-lg font-semibold">{t("previews.content.untitledDraft")}</h2>
            </div>
            <Badge variant="outline">{t("previews.content.unsavedLocal")}</Badge>
          </div>
          <div className="space-y-4 p-4">
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="content-title">{t("previews.content.draftTitle")}</label>
              <Input id="content-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} placeholder={t("previews.content.titlePlaceholder")} />
              <p className="text-xs text-muted-foreground">{t("previews.content.privateLabelHint")}</p>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t("previews.content.previewPlatform")}</legend>
              <div className="flex flex-wrap gap-2">
                {channels.map((item) => (
                  <Button key={item} type="button" size="sm" variant={channel === item ? "secondary" : "outline"} aria-pressed={channel === item} onClick={() => setChannel(item)}>
                    {item === "Instagram" && <Camera aria-hidden="true" />}{item}
                  </Button>
                ))}
              </div>
            </fieldset>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="content-caption">{t("previews.content.caption")}</label>
              <textarea id="content-caption" value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={2_200} rows={7} placeholder={t("previews.content.captionPlaceholder")} className="w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-sm leading-6 outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" />
              <div className="flex justify-between text-xs text-muted-foreground"><span>{t("previews.content.transientDraftNotice")}</span><span>{t("previews.content.charactersRemaining", { count: remaining, formattedCount: formatNumber(remaining, locale) })}</span></div>
            </div>
            <div className="rounded-xl border border-dashed bg-muted/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex size-9 items-center justify-center rounded-lg bg-background text-muted-foreground"><ImagePlus size={18} aria-hidden="true" /></div>
                  <div><p className="text-sm font-medium">{t("previews.content.mediaLibrary")}</p><p className="text-xs text-muted-foreground">{t("previews.content.noFilesLoaded")}</p></div>
                </div>
                <Button variant="outline" disabled><ImagePlus aria-hidden="true" /> {t("previews.content.addMedia")}</Button>
              </div>
              <p className="mt-3 text-xs leading-5 text-muted-foreground">{t("previews.content.mediaUnavailable")}</p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <p className="text-xs text-muted-foreground">{t("previews.content.revisionsUnavailable")}</p>
              <div className="flex gap-2"><Button variant="outline" disabled><Save aria-hidden="true" /> {t("previews.content.saveDraft")}</Button><Button disabled><Send aria-hidden="true" /> {t("previews.content.submitForReview")}</Button></div>
            </div>
          </div>
        </PreviewPanel>

        <PreviewPanel className="overflow-hidden">
          <div className="border-b p-4">
            <SectionLabel>{t("previews.content.layoutPreview")}</SectionLabel>
            <h2 className="mt-2 font-semibold">{t("previews.content.channelPost", { channel })}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("previews.content.layoutOnly")}</p>
          </div>
          <div className="p-4">
            <div className="overflow-hidden rounded-xl border bg-background">
              <div className="flex items-center gap-3 border-b p-4">
                <div className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground"><Sparkles size={16} aria-hidden="true" /></div>
                <div className="min-w-0"><p className="truncate text-sm font-semibold">{t("previews.content.workspaceLabel")}</p><p className="text-xs text-muted-foreground">{t("previews.content.privateDraftPreview")}</p></div>
                <Badge variant="secondary" className="ml-auto">{t("previews.content.previewBadge")}</Badge>
              </div>
              <div className="flex aspect-[4/3] items-center justify-center bg-muted/30 p-5 text-center">
                <div><ImagePlus className="mx-auto size-7 text-muted-foreground/70" aria-hidden="true" /><p className="mt-3 text-sm font-medium">{t("previews.content.mediaPlaceholder")}</p><p className="mt-1 text-xs text-muted-foreground">{t("previews.content.noImageSelected")}</p></div>
              </div>
              <div className="space-y-2 p-4">
                <p className="text-sm font-semibold">{title || t("previews.content.draftTitle")}</p>
                <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{caption || t("previews.content.captionPreviewPlaceholder")}</p>
              </div>
            </div>
          </div>
          <div className="border-t px-4 py-3 text-xs leading-5 text-muted-foreground">{t("previews.content.genericLayoutDisclosure")}</div>
        </PreviewPanel>
      </div>
    </PreviewPage>
  );
}
