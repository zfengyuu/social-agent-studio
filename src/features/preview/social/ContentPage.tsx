import { useState } from "react";
import { Camera, ImagePlus, Save, Send, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PreviewPage, PreviewPanel, SectionLabel } from "./PreviewChrome";

const channels = ["Facebook", "Instagram", "TikTok"] as const;
type Channel = (typeof channels)[number];

export default function ContentPreviewPage() {
  const [channel, setChannel] = useState<Channel>("Facebook");
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const remaining = 2_200 - caption.length;

  return (
    <PreviewPage
      eyebrow="Social · F04-04 / F05-01"
      title="Content studio"
      description="Shape a draft, check its platform presentation, and keep media organized before review."
      featureIds={["F04-04", "F05-01"]}
    >
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(19rem,0.8fr)]">
        <PreviewPanel className="overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b p-5">
            <div>
              <SectionLabel>New content</SectionLabel>
              <h2 className="mt-2 text-lg font-semibold">Untitled draft</h2>
            </div>
            <Badge variant="outline">Unsaved local preview</Badge>
          </div>
          <div className="space-y-5 p-5">
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="content-title">Draft title</label>
              <Input id="content-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} placeholder="Give this draft a clear name" />
              <p className="text-xs text-muted-foreground">Private label for organizing this draft</p>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Preview platform</legend>
              <div className="flex flex-wrap gap-2">
                {channels.map((item) => (
                  <Button key={item} type="button" size="sm" variant={channel === item ? "secondary" : "outline"} aria-pressed={channel === item} onClick={() => setChannel(item)}>
                    {item === "Instagram" && <Camera aria-hidden="true" />}{item}
                  </Button>
                ))}
              </div>
            </fieldset>
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="content-caption">Caption</label>
              <textarea id="content-caption" value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={2_200} rows={9} placeholder="Write a caption for your team to review…" className="w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-sm leading-6 outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" />
              <div className="flex justify-between text-xs text-muted-foreground"><span>Draft text is held only in this page.</span><span>{remaining} characters left</span></div>
            </div>
            <div className="rounded-xl border border-dashed bg-muted/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex size-9 items-center justify-center rounded-lg bg-background text-muted-foreground"><ImagePlus size={18} aria-hidden="true" /></div>
                  <div><p className="text-sm font-medium">Media library</p><p className="text-xs text-muted-foreground">No files loaded</p></div>
                </div>
                <Button variant="outline" disabled><ImagePlus aria-hidden="true" /> Add media</Button>
              </div>
              <p className="mt-3 text-xs leading-5 text-muted-foreground">File import, validation, storage, and profile-specific content folders are not connected.</p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <p className="text-xs text-muted-foreground">Saving creates a durable revision when content storage is implemented.</p>
              <div className="flex gap-2"><Button variant="outline" disabled><Save aria-hidden="true" /> Save draft</Button><Button disabled><Send aria-hidden="true" /> Submit for review</Button></div>
            </div>
          </div>
        </PreviewPanel>

        <PreviewPanel className="overflow-hidden">
          <div className="border-b p-5">
            <SectionLabel>Live layout preview</SectionLabel>
            <h2 className="mt-2 font-semibold">{channel} post</h2>
            <p className="mt-1 text-sm text-muted-foreground">Layout only · not a platform preview</p>
          </div>
          <div className="p-5">
            <div className="overflow-hidden rounded-2xl border bg-background shadow-sm">
              <div className="flex items-center gap-3 border-b p-4">
                <div className="flex size-9 items-center justify-center rounded-full bg-primary/10 text-primary"><Sparkles size={16} aria-hidden="true" /></div>
                <div className="min-w-0"><p className="truncate text-sm font-semibold">Your workspace</p><p className="text-xs text-muted-foreground">Draft preview · private</p></div>
                <Badge variant="secondary" className="ml-auto">Preview</Badge>
              </div>
              <div className="flex aspect-[4/3] items-center justify-center bg-muted/30 p-5 text-center">
                <div><ImagePlus className="mx-auto size-7 text-muted-foreground/70" aria-hidden="true" /><p className="mt-3 text-sm font-medium">Media will appear here</p><p className="mt-1 text-xs text-muted-foreground">No image selected</p></div>
              </div>
              <div className="space-y-2 p-4">
                <p className="text-sm font-semibold">{title || "Draft title"}</p>
                <p className="whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{caption || "Your caption preview will appear here as you write."}</p>
              </div>
            </div>
          </div>
          <div className="border-t px-5 py-4 text-xs leading-5 text-muted-foreground">This is a generic layout preview. Platform-specific rendering, version history, and persistence are not available yet.</div>
        </PreviewPanel>
      </div>
    </PreviewPage>
  );
}
