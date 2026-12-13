import { useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { appErrorKey } from "@/lib/app-errors";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatDateTime, formatNumber } from "@/lib/locale-format";
import { Button } from "@/components/ui/button";

type ReaderItem = {
  externalId: string;
  canonicalUrl?: string | null;
  parentExternalId?: string;
  parentCanonicalUrl?: string;
  message: string | null;
  createdAt: string | null;
  rawSource: Record<string, unknown>;
};

type ReaderBatch<T> = {
  items: T[];
  hasMore: boolean;
  duplicateCount: number;
  incompleteCount: number;
  truncatedCount: number;
  readId: string | null;
};

const READ_LIMIT = 25;

export default function FacebookReaderPanel({
  mappingId,
  pageId,
  canonicalUrl,
}: {
  mappingId: string;
  pageId: string;
  canonicalUrl: string;
}) {
  const { t, i18n } = useTranslation("social");
  const { t: errorsT } = useTranslation("errors");
  const locale = uiLocaleFromLanguage(i18n.language);
  const [accessToken, setAccessToken] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [loadingCommentsFor, setLoadingCommentsFor] = useState<string | null>(null);
  const [posts, setPosts] = useState<ReaderBatch<ReaderItem> | null>(null);
  const [comments, setComments] = useState<Record<string, ReaderBatch<ReaderItem>>>({});
  const [error, setError] = useState<string | null>(null);

  const canRead = accessToken.length > 0 && confirmed && !loadingPosts && !loadingCommentsFor;

  async function readPosts() {
    if (!canRead) return;
    setError(null);
    setPosts(null);
    setComments({});
    setLoadingPosts(true);
    try {
      const batch = await invoke<ReaderBatch<ReaderItem>>("read_facebook_page_posts", {
        mappingId,
        accessToken,
        limit: READ_LIMIT,
      });
      setPosts(batch);
    } catch (readError: unknown) {
      setError(appErrorKey(readError, "facebookPostsReadFailed"));
    } finally {
      setLoadingPosts(false);
    }
  }

  async function readComments(post: ReaderItem) {
    if (!canRead || !posts?.readId) return;
    setError(null);
    setLoadingCommentsFor(post.externalId);
    try {
      const batch = await invoke<ReaderBatch<ReaderItem>>("read_facebook_post_comments", {
        mappingId,
        readId: posts.readId,
        postExternalId: post.externalId,
        accessToken,
        limit: READ_LIMIT,
      });
      setComments((current) => ({ ...current, [post.externalId]: batch }));
    } catch (readError: unknown) {
      setError(appErrorKey(readError, "facebookCommentsReadFailed"));
    } finally {
      setLoadingCommentsFor(null);
    }
  }

  return (
    <section className="space-y-4 rounded-lg border border-border bg-muted/20 p-4" aria-labelledby={`reader-title-${mappingId}`}>
      <div className="space-y-1">
        <h4 id={`reader-title-${mappingId}`} className="font-medium">{t("reader.title")}</h4>
        <p className="break-all text-xs text-muted-foreground">{canonicalUrl} · {t("reader.pageId", { id: pageId })}</p>
        <p className="text-xs leading-5 text-muted-foreground">
          {t("reader.disclosure")}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label className="grid gap-1 text-sm">
          {t("reader.token")}
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            className="h-9 rounded-lg border border-input bg-background px-2.5 font-mono text-xs"
            value={accessToken}
            onChange={(event) => setAccessToken(event.target.value)}
            aria-label={t("reader.token")}
          />
        </label>
        <Button type="button" variant="outline" disabled={!accessToken} onClick={() => setAccessToken("")}>
          {t("reader.clearToken")}
        </Button>
      </div>

      <label className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
        <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        <span>{t("reader.consent")}</span>
      </label>
      <Button type="button" disabled={!canRead} aria-busy={loadingPosts} onClick={() => void readPosts()}>
        {loadingPosts ? t("reader.readingPosts") : t("reader.readPosts")}
      </Button>

      {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{errorsT(error)}</p>}

      {posts && (
        <div className="space-y-3" aria-live="polite">
          <ReadSummary labelKey="posts" batch={posts} />
          {posts.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("reader.noPosts")}</p>
          ) : (
            <div className="space-y-3">
              {posts.items.map((post) => (
                <article key={post.externalId} className="space-y-3 rounded-lg border border-border bg-background p-3">
                  <div className="space-y-1">
                    <p className="whitespace-pre-wrap break-words text-sm">{post.message || t("reader.noPostMessage")}</p>
                    <p className="break-all text-xs text-muted-foreground">
                      ID {post.externalId}{post.createdAt ? <> · <time dateTime={post.createdAt}>{formatDateTime(post.createdAt, locale)}</time></> : ""}
                    </p>
                    {post.canonicalUrl && <a className="text-xs underline" href={post.canonicalUrl} target="_blank" rel="noreferrer">{t("reader.openPost")}</a>}
                  </div>
                  <details>
                    <summary className="cursor-pointer text-xs font-medium">{t("reader.inspectRaw")}</summary>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2 text-xs">{JSON.stringify(post.rawSource, null, 2)}</pre>
                  </details>
                  <Button type="button" variant="outline" size="sm" disabled={!canRead || !posts.readId}
                    aria-busy={loadingCommentsFor === post.externalId}
                    aria-label={t("reader.readCommentsFor", { text: post.message?.slice(0, 60) || t("reader.postFallback"), id: post.externalId })}
                    onClick={() => void readComments(post)}>
                    {loadingCommentsFor === post.externalId ? t("reader.readingComments") : t("reader.readComments")}
                  </Button>
                  {comments[post.externalId] && (
                    <div className="space-y-2 border-t border-border pt-3">
                      <ReadSummary labelKey="comments" batch={comments[post.externalId]} />
                      {comments[post.externalId].items.length === 0 ? (
                        <p className="text-sm text-muted-foreground">{t("reader.noComments")}</p>
                      ) : comments[post.externalId].items.map((comment) => (
                        <div key={comment.externalId} className="space-y-1 rounded-md bg-muted/50 p-3">
                          <p className="whitespace-pre-wrap break-words text-sm">{comment.message || t("reader.noCommentMessage")}</p>
                          <p className="text-xs text-muted-foreground">
                            ID {comment.externalId}{comment.createdAt ? <> · <time dateTime={comment.createdAt}>{formatDateTime(comment.createdAt, locale)}</time></> : ""}
                          </p>
                          <details>
                            <summary className="cursor-pointer text-xs font-medium">{t("reader.inspectRaw")}</summary>
                            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-background p-2 text-xs">{JSON.stringify(comment.rawSource, null, 2)}</pre>
                          </details>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function ReadSummary({ labelKey, batch }: { labelKey: "posts" | "comments"; batch: ReaderBatch<ReaderItem> }) {
  const { t, i18n } = useTranslation("social");
  const locale = uiLocaleFromLanguage(i18n.language);
  const itemCount = batch.items.length;
  const label = t(`reader.${labelKey}`, { count: itemCount });
  const duplicates = batch.duplicateCount > 0
    ? t("reader.duplicateSuffix", {
        count: batch.duplicateCount,
        formattedCount: formatNumber(batch.duplicateCount, locale),
      })
    : "";
  return (
    <div className="space-y-1 text-xs" role="status">
      <p>{t("reader.batch", { count: itemCount, formattedCount: formatNumber(itemCount, locale), label, duplicates })}</p>
      {batch.hasMore
        ? <p className="font-medium text-amber-700 dark:text-amber-400">{t("reader.partialHasMore", { limit: formatNumber(READ_LIMIT, locale) })}</p>
        : !batch.incompleteCount && <p className="text-muted-foreground">{t("reader.noNextPage")}</p>}
      {batch.incompleteCount > 0 && (
        <p className="font-medium text-amber-700 dark:text-amber-400">
          {t("reader.incomplete", {
            count: batch.incompleteCount,
            formattedCount: formatNumber(batch.incompleteCount, locale),
          })}
        </p>
      )}
      {batch.truncatedCount > 0 && (
        <p className="font-medium text-amber-700 dark:text-amber-400">
          {t("reader.truncated", {
            count: batch.truncatedCount,
            formattedCount: formatNumber(batch.truncatedCount, locale),
            limit: formatNumber(READ_LIMIT, locale),
          })}
        </p>
      )}
    </div>
  );
}
